/**
 * Resumen del informe de calidad mediante un servicio de IA (P11 - Actividad 3)
 *
 * Genera un resumen breve en español del reporte de SonarCloud usando el SDK
 * `openai` contra un endpoint compatible (por defecto Gemini Developer API).
 * La entrada se limita a métricas agregadas: nunca se envían código, issues ni
 * tokens. Un fallo de IA es opcional y no altera `status` ni `qualityGate`.
 */

const { redactToken } = require('./sonar-client');

const DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai/';
const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const MAX_WORDS = 80;
const MAX_TOKENS = 256;
const DEFAULT_TIMEOUT_MS = 15000;
const DEFAULT_MAX_RETRIES = 1;

const METRIC_LABELS = Object.freeze({
  coverage: 'cobertura (%)',
  complexity: 'complejidad',
  duplication: 'duplicación (%)',
  bugs: 'bugs',
  vulnerabilities: 'vulnerabilidades',
  securityHotspots: 'security hotspots',
});

/**
 * Prompt inicial (sin restricciones) y prompt mejorado (rol, objetivo,
 * instrucciones, formato y límites). Ambos reciben el mismo contexto para que
 * la comparación de la Actividad 4C aísle el efecto del prompt.
 */
const PROMPTS = Object.freeze({
  basic: {
    system: 'Eres un asistente que resume informes de calidad de software.',
    userPrefix: 'Resume en español el siguiente informe de calidad de SonarCloud:',
    enforceWordLimit: false,
  },
  improved: {
    system: [
      'Eres un asistente técnico especializado en explicar métricas de calidad de software de SonarCloud.',
      'Tu objetivo es redactar un único resumen breve en español sobre el estado del análisis y los motivos del Quality Gate usando únicamente los datos recibidos.',
      'Reglas:',
      '- Responde en texto plano (un solo párrafo), en español, sin Markdown ni listas, y con un máximo de 80 palabras.',
      '- No recalcules métricas, no propongas aprobar ni bloquear la PR, no afirmes que el código es seguro y no inventes datos ni causas.',
      '- Si una métrica figura como ausente, no la infieras ni la estimes.',
    ].join('\n'),
    userPrefix: 'Datos del análisis de calidad de SonarCloud:',
    enforceWordLimit: true,
  },
});

/**
 * Comprueba que el reporte contiene lo mínimo para resumirse y que no está
 * omitido (en cuyo caso no se realiza ninguna llamada).
 * @param {object} report
 */
function assertValidReport(report) {
  if (!report || typeof report !== 'object') {
    throw new Error('Informe de calidad no válido');
  }
  if (report.status === 'skipped') {
    throw new Error('El análisis está omitido; no se genera resumen');
  }
  if (!report.status || !report.qualityGate) {
    throw new Error('El informe debe incluir status y qualityGate');
  }
  if (
    !report.metrics ||
    typeof report.metrics !== 'object' ||
    Object.keys(report.metrics).length === 0
  ) {
    throw new Error('El informe no contiene métricas');
  }
}

/**
 * Construye el contexto específico de la petición: solo datos agregados.
 * @param {object} report
 * @returns {string}
 */
function buildUserContext(report) {
  const lines = [`status: ${report.status}`, `qualityGate: ${report.qualityGate}`];
  const metrics = report.metrics && typeof report.metrics === 'object' ? report.metrics : {};

  for (const key of Object.keys(METRIC_LABELS)) {
    const value = metrics[key];
    const display = value === undefined || value === null ? 'no disponible' : value;
    lines.push(`${key} (${METRIC_LABELS[key]}): ${display}`);
  }

  const thresholds = report.thresholds || {};
  const thresholdParts = [];
  if (thresholds.minCoverage !== null && thresholds.minCoverage !== undefined) {
    thresholdParts.push(`cobertura mínima ${thresholds.minCoverage}%`);
  }
  if (thresholds.maxComplexity !== null && thresholds.maxComplexity !== undefined) {
    thresholdParts.push(`complejidad máxima ${thresholds.maxComplexity}`);
  }
  if (thresholds.maxDuplication !== null && thresholds.maxDuplication !== undefined) {
    thresholdParts.push(`duplicación máxima ${thresholds.maxDuplication}%`);
  }
  if (thresholdParts.length > 0) {
    lines.push(`umbrales: ${thresholdParts.join('; ')}`);
  }

  const reasons = Array.isArray(report.reasons)
    ? report.reasons.filter((r) => typeof r === 'string' && r.trim())
    : [];
  if (reasons.length > 0) {
    lines.push(`motivos: ${reasons.join(' | ')}`);
  }

  return lines.join('\n');
}

/**
 * Construye los mensajes `system` + `user` de la versión de prompt indicada.
 * @param {object} report
 * @param {'basic'|'improved'} [promptVersion]
 * @returns {Array<{role: string, content: string}>}
 */
function buildMessages(report, promptVersion = 'improved') {
  const prompt = PROMPTS[promptVersion];
  if (!prompt) {
    throw new Error(`Versión de prompt desconocida: ${promptVersion}`);
  }
  return [
    { role: 'system', content: prompt.system },
    { role: 'user', content: `${prompt.userPrefix}\n\n${buildUserContext(report)}` },
  ];
}

/**
 * Cuenta palabras separadas por espacios.
 * @param {string} text
 * @returns {number}
 */
function countWords(text) {
  return String(text).trim().split(/\s+/).filter(Boolean).length;
}

/**
 * Crea el cliente del SDK `openai`. El `require` se hace aquí para que el
 * resto del módulo (y sus pruebas) no dependa de la librería instalada.
 * @param {object} options
 * @returns {object}
 */
function createOpenAIClient({ apiKey, baseURL, timeout, maxRetries }) {
  const mod = require('openai');
  const OpenAI = mod.default || mod;
  return new OpenAI({ apiKey, baseURL, timeout, maxRetries });
}

/**
 * Genera el resumen de un informe de calidad.
 * @param {object} report - Reporte de `quality-evaluator`.
 * @param {object} [options]
 * @param {object} [options.client] - Cliente compatible con `openai` (pruebas).
 * @param {'basic'|'improved'} [options.promptVersion]
 * @param {string} [options.model]
 * @param {string} [options.apiKey]
 * @param {string} [options.baseURL]
 * @param {number} [options.timeout]
 * @param {number} [options.maxRetries]
 * @returns {Promise<object>}
 */
async function summarizeQualityReport(report, options = {}) {
  assertValidReport(report);

  const promptVersion = options.promptVersion || 'improved';
  const prompt = PROMPTS[promptVersion];
  if (!prompt) {
    throw new Error(`Versión de prompt desconocida: ${promptVersion}`);
  }

  const apiKey = options.apiKey || process.env.AI_API_KEY || process.env.GEMINI_API_KEY;
  const client =
    options.client ||
    createOpenAIClient({
      apiKey,
      baseURL: options.baseURL || process.env.AI_BASE_URL || DEFAULT_BASE_URL,
      timeout: options.timeout === undefined ? DEFAULT_TIMEOUT_MS : options.timeout,
      maxRetries: options.maxRetries === undefined ? DEFAULT_MAX_RETRIES : options.maxRetries,
    });

  let response;
  try {
    response = await client.chat.completions.create({
      model: options.model || process.env.AI_MODEL || DEFAULT_MODEL,
      messages: buildMessages(report, promptVersion),
      max_tokens: MAX_TOKENS,
      stream: false,
    });
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    throw new Error(redactToken(message, apiKey));
  }

  const choice = response && Array.isArray(response.choices) ? response.choices[0] : null;
  const content = choice && choice.message ? choice.message.content : null;
  if (typeof content !== 'string' || content.trim() === '') {
    throw new Error('Respuesta de IA vacía o con estructura inesperada');
  }

  const summary = content.trim();
  const wordCount = countWords(summary);
  const withinWordLimit = wordCount <= MAX_WORDS;

  return {
    summary,
    wordCount,
    withinWordLimit,
    finishReason: choice.finish_reason || null,
    model: options.model || process.env.AI_MODEL || DEFAULT_MODEL,
    promptVersion,
    warning:
      prompt.enforceWordLimit && !withinWordLimit
        ? `El resumen supera ${MAX_WORDS} palabras (${wordCount})`
        : null,
  };
}

module.exports = {
  DEFAULT_BASE_URL,
  DEFAULT_MODEL,
  DEFAULT_TIMEOUT_MS,
  DEFAULT_MAX_RETRIES,
  MAX_WORDS,
  MAX_TOKENS,
  METRIC_LABELS,
  PROMPTS,
  assertValidReport,
  buildMessages,
  buildUserContext,
  countWords,
  createOpenAIClient,
  summarizeQualityReport,
};
