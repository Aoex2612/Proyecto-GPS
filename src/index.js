const core = require('@actions/core');
const github = require('@actions/github');
const { analyzeQuality } = require('./quality');
const { createGitHubClient } = require('./auth/github-client');
const { detectAuthorship } = require('./classifier');
const {
  buildDeliveryResult,
  renderDeliveryComment,
  notifyPullRequest,
  publishStatusCheck,
} = require('./reporter');

/**
 * Lee un input numérico de la Action.
 * @param {string} name
 * @param {number|null} fallback
 * @returns {number|null}
 */
function getNumberInput(name, fallback) {
  const value = core.getInput(name);
  if (!value) {
    return fallback;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Lee un input booleano de la Action.
 * @param {string} name
 * @param {boolean} fallback
 * @returns {boolean}
 */
function getBooleanInput(name, fallback) {
  const value = core.getInput(name);
  if (!value) {
    return fallback;
  }
  return !['false', '0', 'no'].includes(value.toLowerCase());
}

/**
 * Obtiene los commits y archivos del PR con paginación.
 * @param {object} client
 * @param {{ owner: string, repo: string, pullNumber: number }} target
 * @returns {Promise<Array<object>>}
 */
async function fetchPullRequestCommits(client, { owner, repo, pullNumber }) {
  const commits = await client.paginate(client.rest.pulls.listCommits, {
    owner,
    repo,
    pull_number: pullNumber,
    per_page: 100,
  });

  let prFiles = [];
  if (typeof client.rest?.pulls?.listFiles === 'function') {
    prFiles = await client.paginate(client.rest.pulls.listFiles, {
      owner,
      repo,
      pull_number: pullNumber,
      per_page: 100,
    });
  }

  return commits.map((commit) => ({
    ...commit,
    files: Array.isArray(commit.files) && commit.files.length > 0 ? commit.files : prFiles,
  }));
}

/**
 * Punto de entrada principal de la GitHub Action.
 * Orquesta las fases de análisis de autoría, calidad, publicación en PR y Status Check.
 */
async function run() {
  try {
    core.info('Iniciando AI Authorship & Quality Gate Action...');

    const token = core.getInput('github-token', { required: true });
    const thresholdAi = core.getInput('threshold-ai') || '50';
    const failOnThreshold = getBooleanInput('fail-on-threshold', true);
    const sonarEnabled = getBooleanInput('sonar-enabled', false);
    const failOnQualityGate = getBooleanInput('fail-on-quality-gate', true);

    core.info(`Configuración activa: Umbral IA = ${thresholdAi}%`);

    if (!token) {
      throw new Error('El parámetro github-token es obligatorio.');
    }

    let client = null;
    try {
      client = createGitHubClient(token);
    } catch (error) {
      core.warning(`No se pudo inicializar el cliente de GitHub: ${error.message}`);
    }
    let owner = null;
    let repo = null;
    try {
      ({ owner, repo } = github.context?.repo || {});
    } catch {
      owner = null;
      repo = null;
    }
    const pr = github.context?.payload?.pull_request;
    const isPullRequest = github.context?.eventName === 'pull_request' && Boolean(pr?.number);
    const targetSha = pr?.head?.sha || github.context?.sha;

    // 1. Análisis de autoría
    let commits = [];
    if (client && isPullRequest && owner && repo) {
      try {
        commits = await fetchPullRequestCommits(client, {
          owner,
          repo,
          pullNumber: pr.number,
        });
      } catch (error) {
        core.warning(`No se pudieron obtener los commits de la PR: ${error.message}`);
      }
    }

    const authorship = detectAuthorship({
      commits,
      thresholdAi,
      delivery: {
        repository: owner && repo ? `${owner}/${repo}` : null,
        pullRequest: pr?.number || null,
        baseBranch: pr?.base?.ref || null,
        headBranch: pr?.head?.ref || null,
        commitSha: targetSha || null,
      },
    });

    // 2. Análisis de calidad (SonarCloud)
    let quality;
    try {
      quality = await analyzeQuality({
        enabled: sonarEnabled,
        token: core.getInput('sonar-token'),
        hostUrl: core.getInput('sonar-host-url') || 'https://sonarcloud.io',
        projectKey:
          core.getInput('sonar-project-key') ||
          (process.env.GITHUB_REPOSITORY || '').replace('/', '_'),
        thresholds: {
          minCoverage: getNumberInput('sonar-min-coverage', 80),
          maxComplexity: getNumberInput('sonar-max-complexity', null),
          maxDuplication: getNumberInput('sonar-max-duplication', 3),
        },
        qualityGateRequired: getBooleanInput('sonar-quality-gate-required', true),
      });
    } catch (error) {
      core.warning(`No se pudo ejecutar el análisis de calidad: ${error.message}`);
      quality = {
        source: 'sonarqube',
        status: 'skipped',
        reasons: [error.message],
      };
    }

    core.setOutput('quality-status', quality.status);
    core.setOutput('quality-summary', JSON.stringify(quality));
    core.info(`Estado del análisis de calidad: ${quality.status}`);

    // 3. Consolidar resultado de entrega (HU02)
    const deliveryResult = buildDeliveryResult({
      authorship,
      quality,
      thresholdAi,
      failOnThreshold,
    });

    const reviewStatus = !client && !sonarEnabled && !isPullRequest ? 'pending' : deliveryResult.status;
    core.setOutput('review-status', reviewStatus);
    core.setOutput('metrics-summary', JSON.stringify(deliveryResult));

    // 4. Publicar comentario en PR (solo en evento pull_request)
    if (client && isPullRequest && owner && repo) {
      try {
        const body = renderDeliveryComment(deliveryResult);
        await notifyPullRequest(client, {
          owner,
          repo,
          pullNumber: pr.number,
          body,
        });
      } catch (error) {
        core.warning(`No se pudo publicar el comentario en la PR: ${error.message}`);
      }
    }

    // 5. Publicar Status Check sobre head.sha (en PR y en push)
    if (client && owner && repo && targetSha) {
      await publishStatusCheck(client, {
        owner,
        repo,
        sha: targetSha,
        result: deliveryResult,
      });
    }

    // 6. Aplicar fallo solo al final, tras publicar comentario y check
    if (deliveryResult.exceedsThreshold && failOnThreshold) {
      core.setFailed(
        `El porcentaje de código asistido por IA supera el umbral permitido (${thresholdAi}%).`,
      );
      return;
    }

    if (sonarEnabled && quality.status === 'failed' && failOnQualityGate) {
      const reasons = (quality.reasons || []).join('; ');
      core.setFailed(`El Quality Gate de SonarCloud ha fallado: ${reasons}`);
    }
  } catch (error) {
    core.setFailed(`Fallo en la ejecución: ${error.message}`);
  }
}

if (require.main === module) {
  run();
}

module.exports = { run, getNumberInput, getBooleanInput, fetchPullRequestCommits };
