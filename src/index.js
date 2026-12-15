const core = require('@actions/core');
const github = require('@actions/github');
const { createGitHubClient } = require('./auth/github-client');
const { loadDeliveryCommits } = require('./pipeline/authorship-handler');
const { detectAuthorship } = require('./classifier');
const { saveClassification } = require('./persistence');
const { analyzeQuality } = require('./quality');
const { summarizeQualityReport } = require('./quality/ai-summary');
const {
  REPORT_MARKER,
  buildEnrichedReport,
  formatConsoleSummary,
  publishContinuously,
} = require('./reporter');
const { logger } = require('./utils/logger');
const { withRetry } = require('./utils/retry');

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
 * Extrae los metadatos de entrega del contexto de GitHub Actions.
 * @param {object} [context]
 * @param {object} [env]
 * @returns {object}
 */
function resolveDelivery(context = github.context, env = process.env) {
  const payload = context?.payload || {};
  const pullRequest = payload.pull_request || null;
  let repository = payload.repository?.full_name || env.GITHUB_REPOSITORY || null;

  if (!repository) {
    try {
      const owner = context?.repo?.owner || '';
      const repo = context?.repo?.repo || '';
      if (owner && repo) {
        repository = `${owner}/${repo}`;
      }
    } catch {
      repository = null;
    }
  }

  return {
    repository,
    pullRequest: pullRequest?.number || payload.number || null,
    baseBranch: pullRequest?.base?.ref || env.GITHUB_BASE_REF || null,
    headBranch: pullRequest?.head?.ref || env.GITHUB_HEAD_REF || null,
    commitSha: pullRequest?.head?.sha || context?.sha || env.GITHUB_SHA || null,
  };
}

/**
 * Ejecuta el análisis de autoría y persiste `metrics.json` si hay contexto de entrega.
 * @param {object} options
 * @returns {Promise<object|null>}
 */
async function runAuthorshipAnalysis({ client, delivery, thresholdAi, metricsPath }) {
  if (!delivery.repository || (!delivery.pullRequest && !delivery.commitSha)) {
    core.warning('Sin contexto de PR o commit; se omite el análisis de autoría.');
    return null;
  }

  const commits = await withRetry(() => loadDeliveryCommits(client, delivery), { logger });
  const report = detectAuthorship({ commits, thresholdAi, delivery });

  if (metricsPath) {
    await saveClassification(report, { filePath: metricsPath });
  }

  core.info(formatConsoleSummary(report));
  return report;
}

/**
 * Ejecuta la consulta de calidad en SonarCloud y el resumen IA opcional (P11).
 * @param {object} options
 * @returns {Promise<object>}
 */
async function runQualityAnalysis({ sonarEnabled, repository }) {
  let quality;
  try {
    quality = await analyzeQuality({
      enabled: sonarEnabled,
      token: core.getInput('sonar-token'),
      hostUrl: core.getInput('sonar-host-url') || 'https://sonarcloud.io',
      projectKey:
        core.getInput('sonar-project-key') || (repository || '').replace('/', '_'),
      thresholds: {
        minCoverage: getNumberInput('sonar-min-coverage', 80),
        maxComplexity: getNumberInput('sonar-max-complexity', null),
        maxDuplication: getNumberInput('sonar-max-duplication', 3),
      },
      qualityGateRequired: getBooleanInput('sonar-quality-gate-required', true),
    });
  } catch (error) {
    core.warning(`No se pudo ejecutar el análisis de calidad: ${error.message}`);
    return {
      source: 'sonarqube',
      status: 'skipped',
      reasons: [error.message],
    };
  }

  const aiApiKey =
    core.getInput('ai-api-key') || process.env.AI_API_KEY || process.env.GEMINI_API_KEY;
  if (aiApiKey && quality.status !== 'skipped') {
    core.setSecret(aiApiKey);
    try {
      const aiResult = await summarizeQualityReport(quality, {
        apiKey: aiApiKey,
        model: core.getInput('ai-model') || process.env.AI_MODEL || undefined,
        baseURL: core.getInput('ai-base-url') || process.env.AI_BASE_URL || undefined,
      });
      return { ...quality, aiSummary: aiResult.summary };
    } catch (error) {
      core.warning(`No se pudo generar el resumen IA de calidad: ${error.message}`);
    }
  }

  return quality;
}

/**
 * Añade la sección de calidad de SonarCloud al cuerpo Markdown antes del marcador.
 * @param {string} body
 * @param {object} quality
 * @returns {string}
 */
function appendQualitySection(body, quality) {
  if (!quality || quality.status === 'skipped') {
    return body;
  }

  const lines = [
    '### 🧪 Control de Calidad (SonarCloud)',
    '',
    `- **Estado:** \`${quality.status}\` (Quality Gate: \`${quality.qualityGate || 'NONE'}\`)`,
  ];

  if (quality.metrics) {
    const { coverage, duplication, complexity, bugs, vulnerabilities } = quality.metrics;
    lines.push(
      `- **Métricas:** Cobertura ${coverage ?? '-'}% | Duplicación ${duplication ?? '-'}% | Complejidad ${complexity ?? '-'} | Bugs ${bugs ?? 0} | Vulnerabilidades ${vulnerabilities ?? 0}`,
    );
  }

  if (quality.aiSummary) {
    lines.push(`- **Resumen IA:** ${quality.aiSummary}`);
  }

  const section = `${lines.join('\n')}\n`;
  if (body.includes(REPORT_MARKER)) {
    return body.replace(REPORT_MARKER, `${section}\n${REPORT_MARKER}`);
  }
  return `${body}\n\n${section}\n${REPORT_MARKER}`;
}

/**
 * Publica o actualiza el informe en la Pull Request cuando hay contexto de PR.
 * @param {object} options
 */
async function publishPrReport({ client, authorshipReport, quality, delivery }) {
  if (!delivery.repository || !delivery.pullRequest || !authorshipReport) {
    return;
  }

  const [owner, repo] = delivery.repository.split('/');
  const enriched = buildEnrichedReport(authorshipReport, {
    owner,
    repo,
    pullNumber: delivery.pullRequest,
  });
  enriched.body = appendQualitySection(enriched.body, quality);

  const summary = await publishContinuously(client, [enriched]);
  if (summary.failed > 0) {
    const reason = summary.results[0]?.error || 'Error desconocido';
    core.warning(`No se pudo publicar el informe en la PR #${delivery.pullRequest}: ${reason}`);
  }
}

/**
 * Calcula el estado global de revisión combinando autoría y calidad.
 * @param {object} options
 * @returns {string}
 */
function resolveReviewStatus({ authorshipReport, quality, sonarEnabled }) {
  const authorshipFailed = Boolean(authorshipReport?.verdict?.exceedsThreshold);
  const qualityFailed = sonarEnabled && quality.status === 'failed';
  if (authorshipFailed || qualityFailed) {
    return 'failed';
  }

  const authorshipWarning = authorshipReport?.verdict?.status === 'review_required';
  const qualityWarning = sonarEnabled && quality.status === 'warning';
  if (authorshipWarning || qualityWarning) {
    return 'warning';
  }

  if (authorshipReport) {
    return 'passed';
  }

  return sonarEnabled ? quality.status : 'pending';
}

/**
 * Punto de entrada principal de la GitHub Action.
 * Orquesta autoría, persistencia, calidad (SonarCloud + resumen IA) y notificación en PR.
 */
async function run() {
  try {
    core.info('Iniciando AI Authorship & Quality Gate Action...');

    const token = core.getInput('github-token', { required: true });
    if (!token) {
      throw new Error('El parámetro github-token es obligatorio.');
    }

    const thresholdAi = getNumberInput('threshold-ai', 50);
    const failOnThreshold = getBooleanInput('fail-on-threshold', true);
    const sonarEnabled = getBooleanInput('sonar-enabled', false);
    const failOnQualityGate = getBooleanInput('fail-on-quality-gate', true);
    const metricsPath = core.getInput('metrics-path') || 'metrics.json';

    core.info(`Configuración activa: Umbral IA = ${thresholdAi}%`);

    const delivery = resolveDelivery();
    const client = createGitHubClient(token);

    let authorshipReport = null;
    try {
      authorshipReport = await runAuthorshipAnalysis({
        client,
        delivery,
        thresholdAi,
        metricsPath,
      });
    } catch (error) {
      core.warning(`No se pudo completar el análisis de autoría: ${error.message}`);
    }

    const quality = await runQualityAnalysis({
      sonarEnabled,
      repository: delivery.repository,
    });

    core.setOutput('quality-status', quality.status);
    core.setOutput('quality-summary', JSON.stringify(quality));
    core.setOutput(
      'metrics-summary',
      JSON.stringify(
        authorshipReport
          ? {
              delivery: authorshipReport.delivery,
              authorship: authorshipReport.authorship,
              verdict: authorshipReport.verdict,
              thresholdAi: authorshipReport.thresholdAi,
            }
          : { status: 'skipped' },
      ),
    );
    core.info(`Estado del análisis de calidad: ${quality.status}`);

    try {
      await publishPrReport({ client, authorshipReport, quality, delivery });
    } catch (error) {
      core.warning(`Fallo al intentar publicar el informe en la PR: ${error.message}`);
    }

    const reviewStatus = resolveReviewStatus({ authorshipReport, quality, sonarEnabled });
    core.setOutput('review-status', reviewStatus);

    const failureReasons = [];
    if (failOnThreshold && authorshipReport?.verdict?.exceedsThreshold) {
      failureReasons.push(
        `El porcentaje de IA (${authorshipReport.authorship.percentage.aiAssisted}%) supera el umbral (${thresholdAi}%)`,
      );
    }
    if (sonarEnabled && quality.status === 'failed' && failOnQualityGate) {
      failureReasons.push(`El Quality Gate de SonarCloud ha fallado: ${(quality.reasons || []).join('; ')}`);
    }

    if (failureReasons.length > 0) {
      core.setFailed(failureReasons.join(' | '));
    }
  } catch (error) {
    core.setFailed(`Fallo en la ejecución: ${error.message}`);
  }
}

if (require.main === module) {
  void run();
}

module.exports = {
  appendQualitySection,
  resolveDelivery,
  resolveReviewStatus,
  run,
};
