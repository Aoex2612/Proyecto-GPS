const core = require('@actions/core');
const github = require('@actions/github');

const { analyzeQuality } = require('./quality');
const { detectAuthorship } = require('./classifier');
const { createGitHubClient } = require('./auth/github-client');
const { notifyPullRequest } = require('./reporter/pr-notifier');
const { formatConsoleSummary } = require('./reporter/authorship-report');
const { buildDeliveryResult } = require('./reporter/delivery-result');
const { renderDeliveryComment } = require('./reporter/delivery-comment');
const { publishStatusCheck, DEFAULT_CONTEXT } = require('./reporter/status-check');
const { redactSecrets } = require('./security/delivery-guard');

const PAGE_SIZE = 100;
const MAX_COMMITS = 1000;
const MAX_ENRICHED_COMMITS = 20;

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
 * Resuelve `owner` y `repo` a partir del payload o del entorno de Actions.
 * @param {object} [payload]
 * @returns {{owner: string|null, repo: string|null}}
 */
function resolveRepository(payload = {}) {
  const fullName = payload?.repository?.full_name || process.env.GITHUB_REPOSITORY || '';
  const [fullOwner, fullRepo] = String(fullName).split('/');

  return {
    owner: payload?.repository?.owner?.login || fullOwner || github.context.repo?.owner || null,
    repo: payload?.repository?.name || fullRepo || github.context.repo?.repo || null,
  };
}

/**
 * Construye el contexto de entrega a partir del evento de GitHub.
 * @returns {object} Target con tipo, owner/repo, PR/SHA y contrato `delivery`.
 */
function resolveDeliveryTarget() {
  const eventName = github.context.eventName;
  const payload = github.context.payload || {};

  if (eventName === 'pull_request' && payload.pull_request) {
    const { owner, repo } = resolveRepository(payload);
    const pullRequest = payload.pull_request;
    const pullNumber = payload.number || pullRequest.number || github.context.issue?.number || null;
    const sha = pullRequest.head?.sha || null;

    return {
      kind: 'pull_request',
      owner,
      repo,
      pullNumber,
      sha,
      delivery: {
        repository: owner && repo ? `${owner}/${repo}` : null,
        pullRequest: pullNumber,
        baseBranch: pullRequest.base?.ref || null,
        headBranch: pullRequest.head?.ref || null,
        commitSha: sha,
      },
    };
  }

  if (eventName === 'push') {
    const { owner, repo } = resolveRepository(payload);
    const ref = String(payload.ref || '');
    const branch = ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : ref || null;
    const sha = payload.after || payload.head_commit?.id || null;

    return {
      kind: 'push',
      owner,
      repo,
      pullNumber: null,
      sha,
      delivery: {
        repository: owner && repo ? `${owner}/${repo}` : null,
        pullRequest: null,
        baseBranch: branch,
        headBranch: null,
        commitSha: sha,
      },
    };
  }

  return { kind: 'none' };
}

/**
 * Lista los commits de la entrega con paginación y un tope de seguridad.
 * @param {object} client
 * @param {object} target
 * @returns {Promise<Array<object>>}
 */
async function fetchDeliveryCommits(client, target) {
  const method =
    target.kind === 'pull_request'
      ? client.rest?.pulls?.listCommits
      : client.rest?.repos?.listCommits;

  if (typeof method !== 'function') {
    throw new Error('Cliente de GitHub no válido: no se puede listar los commits de la entrega.');
  }

  const params =
    target.kind === 'pull_request'
      ? {
          owner: target.owner,
          repo: target.repo,
          pull_number: target.pullNumber,
          per_page: PAGE_SIZE,
        }
      : {
          owner: target.owner,
          repo: target.repo,
          sha: target.sha,
          per_page: PAGE_SIZE,
        };

  const commits = await github.paginate(method, params);
  const list = Array.isArray(commits) ? commits : [];

  if (list.length > MAX_COMMITS) {
    core.warning(
      `La entrega supera ${MAX_COMMITS} commits; se analizarán los primeros ${MAX_COMMITS}.`,
    );
    return list.slice(0, MAX_COMMITS);
  }

  return list;
}

/**
 * Enriquece con parches los commits no humanos que no los traen de la lista.
 *
 * GitHub no incluye `files[].patch` en `listCommits`, por lo que solo se pide
 * `repos.getCommit` para las aportaciones que requieren supervisión. El número
 * de peticiones queda acotado para no saturar la Action con diffs masivos.
 *
 * @param {object} client
 * @param {object} target
 * @param {Array<object>} commits
 * @param {object} authorship
 * @param {number|string} thresholdAi
 * @returns {Promise<object>} Autoría enriquecida o la original si no cambia.
 */
async function enrichCommitsWithPatches(client, target, commits, authorship, thresholdAi) {
  const contributions = Array.isArray(authorship?.contributions) ? authorship.contributions : [];
  const needing = contributions.filter(
    (contribution) =>
      contribution.origin !== 'human' &&
      contribution.sha &&
      (!Array.isArray(contribution.files) || contribution.files.length === 0),
  );

  if (needing.length === 0) {
    return authorship;
  }

  if (typeof client.rest?.repos?.getCommit !== 'function') {
    return authorship;
  }

  if (needing.length > MAX_ENRICHED_COMMITS) {
    core.warning(
      `Se limitan a ${MAX_ENRICHED_COMMITS} las consultas de parches para acotar el procesamiento.`,
    );
  }

  const bySha = new Map(commits.map((commit) => [commit.sha, commit]));
  let enriched = false;

  for (const contribution of needing.slice(0, MAX_ENRICHED_COMMITS)) {
    try {
      const response = await client.rest.repos.getCommit({
        owner: target.owner,
        repo: target.repo,
        ref: contribution.sha,
      });
      const files = response?.data?.files;
      const original = bySha.get(contribution.sha);

      if (original && Array.isArray(files)) {
        original.files = files;
        enriched = true;
      }
    } catch (error) {
      const message = redactSecrets(error?.message || String(error));
      core.warning(
        `No se pudieron obtener los parches del commit ${String(contribution.sha).slice(
          0,
          7,
        )}: ${message}`,
      );
    }
  }

  return enriched
    ? detectAuthorship({ commits, delivery: target.delivery, thresholdAi })
    : authorship;
}

/**
 * Aplica el bloqueo configurado y llama a `core.setFailed` al final.
 * @param {object} options
 * @returns {void}
 */
function applyConfiguredFailures({ result, quality, failOnThreshold, failOnQualityGate }) {
  const failures = [];
  const thresholdExceeded = Boolean(result.threshold?.exceeded);

  if (failOnThreshold && thresholdExceeded) {
    failures.push(
      `El porcentaje de código asistido por IA (${result.threshold?.detected ?? 0}%) supera el umbral configurado (${result.threshold?.value ?? result.thresholdAi}%).`,
    );
  }

  if (failOnQualityGate && quality.status === 'failed') {
    const reasons = (quality.reasons || []).join('; ');
    failures.push(`El Quality Gate de SonarCloud ha fallado: ${reasons}`);
  }

  if (failures.length > 0) {
    core.setFailed(failures.join(' | '));
  }
}

/**
 * Ejecuta el flujo heredado cuando el evento no es una PR ni un push.
 *
 * Mantiene el comportamiento previo para ejecuciones locales y para las
 * pruebas de integración de calidad, de modo que la Action no falla por no
 * disponer de contexto de GitHub.
 *
 * @param {object} options
 * @returns {void}
 */
function runWithoutDeliveryContext({ quality, sonarEnabled, failOnQualityGate }) {
  const reviewStatus = sonarEnabled ? quality.status : 'pending';

  core.setOutput('review-status', reviewStatus);
  core.setOutput(
    'metrics-summary',
    JSON.stringify(
      redactSecrets({
        status: reviewStatus,
        quality,
        authorship: null,
        reasons: Array.isArray(quality.reasons) ? quality.reasons : [],
      }),
    ),
  );

  if (sonarEnabled && quality.status === 'failed' && failOnQualityGate) {
    const reasons = (quality.reasons || []).join('; ');
    core.setFailed(`El Quality Gate de SonarCloud ha fallado: ${reasons}`);
    return;
  }

  core.info('No hay contexto de entrega (PR/push); se omite la publicación en GitHub.');
}

/**
 * Ejecuta el análisis y la publicación de la entrega en PR o push.
 *
 * @param {object} options
 * @returns {Promise<object|null>}
 */
async function runDelivery({
  client,
  target,
  quality,
  thresholdAi,
  failOnThreshold,
  failOnQualityGate,
}) {
  let commits = [];
  let analysisError = null;

  try {
    commits = await fetchDeliveryCommits(client, target);
  } catch (error) {
    analysisError = redactSecrets(error?.message || String(error));
    core.warning(
      `No se pudieron obtener los commits de la entrega; el dictamen será fail-closed: ${analysisError}`,
    );
  }

  let authorship;
  try {
    authorship = detectAuthorship({
      commits,
      delivery: target.delivery,
      thresholdAi,
    });
    authorship = await enrichCommitsWithPatches(client, target, commits, authorship, thresholdAi);
    core.info(formatConsoleSummary(authorship));
  } catch (error) {
    analysisError = analysisError || redactSecrets(error?.message || String(error));
    core.warning(`No se pudo analizar la autoría de la entrega: ${analysisError}`);
    authorship = {
      delivery: target.delivery,
      authorship: {
        human: 0,
        aiAssisted: 0,
        unknown: 0,
        total: 0,
        percentage: { human: 0, aiAssisted: 0, unknown: 0 },
        lines: { human: 0, aiAssisted: 0, unknown: 0, total: 0 },
      },
      verdict: {
        status: 'review_required',
        exceedsThreshold: false,
        reasons: [`No se pudo analizar la autoría: ${analysisError}`],
      },
      thresholdAi,
      contributions: [],
    };
  }

  const result = buildDeliveryResult({
    authorship,
    quality,
    thresholdAi,
    failOnThreshold,
  });

  if (analysisError) {
    result.status = 'failed';
    result.reasons = [
      `No se pudo completar el análisis de la entrega: ${analysisError}`,
      ...result.reasons,
    ];
  }

  core.setOutput('review-status', result.status);
  core.setOutput('metrics-summary', JSON.stringify(redactSecrets(result)));

  // El comentario solo se publica en Pull Requests. Un fallo de publicación no
  // impide intentar el Status Check ni ejecutar el resto del flujo.
  if (target.kind === 'pull_request') {
    try {
      await notifyPullRequest(client, {
        owner: target.owner,
        repo: target.repo,
        pullNumber: target.pullNumber,
        body: renderDeliveryComment(result),
      });
    } catch (error) {
      const message = redactSecrets(error?.message || String(error));
      core.warning(`No se pudo publicar el comentario de la PR: ${message}`);
    }
  }

  await publishStatusCheck(client, {
    owner: target.owner,
    repo: target.repo,
    sha: target.sha,
    result,
    context: DEFAULT_CONTEXT,
  });

  applyConfiguredFailures({ result, quality, failOnThreshold, failOnQualityGate });

  return result;
}

/**
 * Punto de entrada principal de la GitHub Action.
 * Orquesta el análisis de calidad, la detección de autoría, la publicación del
 * comentario y el Status Check de la entrega.
 */
async function run() {
  try {
    core.info('Iniciando AI Authorship & Quality Gate Action...');

    const token = core.getInput('github-token', { required: true });
    const thresholdAi = core.getInput('threshold-ai') || '50';

    core.info(`Configuración activa: Umbral IA = ${thresholdAi}%`);

    // Comprobación mínima de presencia de token
    if (!token) {
      throw new Error('El parámetro github-token es obligatorio.');
    }

    const sonarEnabled = getBooleanInput('sonar-enabled', false);
    const failOnThreshold = getBooleanInput('fail-on-threshold', true);
    const failOnQualityGate = getBooleanInput('fail-on-quality-gate', true);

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
      const message = redactSecrets(error?.message || String(error));
      core.warning(`No se pudo ejecutar el análisis de calidad: ${message}`);
      quality = {
        source: 'sonarqube',
        status: 'skipped',
        reasons: [message],
      };
    }

    core.setOutput('quality-status', quality.status);
    core.setOutput('quality-summary', JSON.stringify(quality));
    core.info(`Estado del análisis de calidad: ${quality.status}`);

    const target = resolveDeliveryTarget();

    if (target.kind === 'none') {
      runWithoutDeliveryContext({ quality, sonarEnabled, failOnQualityGate });
      return;
    }

    const client = createGitHubClient(token);

    await runDelivery({
      client,
      target,
      quality,
      thresholdAi,
      failOnThreshold,
      failOnQualityGate,
    });
  } catch (error) {
    const message = redactSecrets(error?.message || String(error));
    core.setFailed(`Fallo en la ejecución: ${message}`);
  }
}

if (require.main === module) {
  run();
}

module.exports = { run };
