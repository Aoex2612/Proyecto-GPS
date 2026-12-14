/**
 * CLI para generar `quality-report.json` desde el job de CI (HU01 - T4)
 *
 * Responsable: Germán Peláez Gallardo (GG)
 * Revisor asignado: Félix Jiménez Almanza (FA)
 *
 * Uso en el workflow:
 *   node src/quality/cli.js
 *
 * Variables de entorno:
 *   SONAR_TOKEN, SONAR_HOST_URL, SONAR_PROJECT_KEY, SONAR_MIN_COVERAGE,
 *   SONAR_MAX_COMPLEXITY, SONAR_MAX_DUPLICATION, SONAR_QUALITY_GATE_REQUIRED,
 *   SONAR_FAIL_ON_QUALITY_GATE y SONAR_REPORT_PATH.
 *   Opcionales para el resumen: AI_API_KEY (o GEMINI_API_KEY), AI_BASE_URL,
 *   AI_MODEL, AI_PROMPT_VERSION.
 */

const fs = require('fs/promises');
const path = require('path');
const { analyzeQuality } = require('./index');
const { summarizeQualityReport } = require('./ai-summary');

/**
 * Convierte un valor de entorno en número.
 * @param {*} value
 * @param {number|null} fallback
 * @returns {number|null}
 */
function parseNumber(value, fallback) {
  if (value === undefined || value === null || value === '') {
    return fallback;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Convierte un valor de entorno en booleano.
 * @param {*} value
 * @param {boolean} fallback
 * @returns {boolean}
 */
function parseBoolean(value, fallback = true) {
  if (value === undefined || value === null || value === '') {
    return fallback;
  }
  return !['false', '0', 'no'].includes(String(value).toLowerCase());
}

/**
 * Construye la configuración del análisis a partir del entorno.
 * @param {object} [env]
 * @returns {object}
 */
function buildConfigFromEnv(env = process.env) {
  return {
    enabled: parseBoolean(env.SONAR_ENABLED, true),
    token: env.SONAR_TOKEN,
    hostUrl: env.SONAR_HOST_URL || 'https://sonarcloud.io',
    projectKey: env.SONAR_PROJECT_KEY,
    thresholds: {
      minCoverage: parseNumber(env.SONAR_MIN_COVERAGE, 80),
      maxComplexity: parseNumber(env.SONAR_MAX_COMPLEXITY, null),
      maxDuplication: parseNumber(env.SONAR_MAX_DUPLICATION, 3),
    },
    qualityGateRequired: parseBoolean(env.SONAR_QUALITY_GATE_REQUIRED, true),
    failOnQualityGate: parseBoolean(env.SONAR_FAIL_ON_QUALITY_GATE, true),
  };
}

/**
 * Añade `aiSummary` al reporte si hay clave configurada. Un fallo de IA deja
 * el reporte intacto: nunca cambia `status` ni `qualityGate`.
 * @param {object} report
 * @param {object} env
 * @param {object} deps
 * @param {Function} deps.summarizeImpl
 * @param {object} deps.logger
 * @returns {Promise<object>}
 */
async function attachAiSummary(report, env, { summarizeImpl, logger }) {
  const apiKey = env.AI_API_KEY || env.GEMINI_API_KEY;
  if (!apiKey || report.status === 'skipped') {
    return report;
  }
  try {
    const result = await summarizeImpl(report, {
      apiKey,
      model: env.AI_MODEL,
      baseURL: env.AI_BASE_URL,
      promptVersion: env.AI_PROMPT_VERSION,
    });
    return { ...report, aiSummary: result.summary };
  } catch (error) {
    logger.warn(`[sonar] Sin resumen de IA: ${error.message}`);
    return report;
  }
}

/**
 * Ejecuta el análisis y escribe el reporte en disco.
 * @param {object} [options]
 * @param {object} [options.env]
 * @param {string} [options.cwd]
 * @param {Function} [options.fetchImpl]
 * @param {Function} [options.writeFileImpl]
 * @param {Function} [options.summarizeImpl]
 * @param {object} [options.logger]
 * @returns {Promise<{report: object, reportPath: string, exitCode: number}>}
 */
async function runCli({
  env = process.env,
  cwd = process.cwd(),
  fetchImpl,
  writeFileImpl = fs.writeFile,
  summarizeImpl = summarizeQualityReport,
  // eslint-disable-next-line no-console
  logger = console,
} = {}) {
  const config = buildConfigFromEnv(env);
  const baseReport = await analyzeQuality({ ...config, fetchImpl });
  const report = await attachAiSummary(baseReport, env, { summarizeImpl, logger });
  const reportPath = path.resolve(cwd, env.SONAR_REPORT_PATH || 'quality-report.json');

  await writeFileImpl(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  const exitCode = report.status === 'failed' && config.failOnQualityGate ? 1 : 0;
  return { report, reportPath, exitCode };
}

/**
 * Punto de entrada del CLI.
 */
async function main() {
  try {
    const { report, reportPath, exitCode } = await runCli();
    // eslint-disable-next-line no-console
    console.log(`[sonar] Estado: ${report.status} (${reportPath})`);
    for (const reason of report.reasons || []) {
      // eslint-disable-next-line no-console
      console.log(`[sonar] - ${reason}`);
    }
    if (report.aiSummary) {
      // eslint-disable-next-line no-console
      console.log(`[sonar] Resumen IA: ${report.aiSummary}`);
    }
    process.exitCode = exitCode;
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error(`[sonar] Error: ${error.message}`);
    process.exitCode = 1;
  }
}

if (require.main === module) {
  void main();
}

module.exports = { attachAiSummary, buildConfigFromEnv, parseBoolean, parseNumber, runCli };
