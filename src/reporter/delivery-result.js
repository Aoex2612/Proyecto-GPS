/**
 * Consolidación del resultado de la entrega (HU02)
 *
 * Convierte la salida del detector de autoría (`detectAuthorship`) y del
 * evaluador de calidad (`evaluateQuality`) en un único objeto estable que
 * consumen el comentario de la PR, el Status Check y los outputs de la Action.
 *
 * La función es pura: no realiza llamadas de red y no modifica sus entradas.
 */

const DEFAULT_AI_THRESHOLD = 50;
const MAX_ATTENTION_ENTRIES = 20;
const MAX_FILES_PER_ATTENTION = 20;
const MAX_RANGES_PER_FILE = 20;

/**
 * Convierte un valor en un entero no negativo.
 * @param {*} value
 * @returns {number}
 */
function toCount(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * Normaliza un umbral de IA al rango 0-100.
 * @param {*} value
 * @param {number} [fallback=DEFAULT_AI_THRESHOLD]
 * @returns {number}
 */
function normalizeThreshold(value, fallback = DEFAULT_AI_THRESHOLD) {
  if (value === undefined || value === null || String(value).trim() === '') {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.min(Math.max(parsed, 0), 100);
}

/**
 * Calcula un porcentaje con un decimal.
 * @param {*} value
 * @param {number} part
 * @param {number} total
 * @returns {number}
 */
function resolvePercentage(value, part, total) {
  const parsed = Number(value);
  if (Number.isFinite(parsed)) {
    return Number(parsed.toFixed(1));
  }
  if (total <= 0 || part <= 0) {
    return 0;
  }
  return Number(((part / total) * 100).toFixed(1));
}

/**
 * Normaliza el origen de una aportación.
 * @param {string|null|undefined} origin
 * @returns {string}
 */
function normalizeOrigin(origin) {
  if (origin === 'human') {
    return 'human';
  }
  if (origin === 'ai-assisted' || origin === 'ai_assisted' || origin === 'ai') {
    return 'ai-assisted';
  }
  return origin || 'unknown';
}

/**
 * Normaliza el nombre visible de un autor.
 * @param {object|string|null|undefined} author
 * @returns {string}
 */
function resolveAuthorName(author) {
  if (!author) {
    return 'Desconocido';
  }
  if (typeof author === 'string') {
    return author;
  }
  return author.name || author.login || author.email || 'Desconocido';
}

/**
 * Extrae los rangos de líneas añadidas a partir de un parche unificado.
 *
 * Cada hunk `@@ -a,b +c,d @@` fija el número de línea del nuevo fichero.
 * Las líneas de contexto avanzan el contador, las eliminadas no y las
 * añadidas se agrupan en rangos contiguos.
 *
 * @param {string} patch
 * @returns {Array<{start: number, end: number}>}
 */
function extractAddedRanges(patch) {
  if (typeof patch !== 'string' || patch.length === 0) {
    return [];
  }

  const ranges = [];
  let current = null;
  let newLine = 0;

  const pushCurrent = () => {
    if (current) {
      ranges.push(current);
      current = null;
    }
  };

  for (const rawLine of patch.split(/\r?\n/)) {
    const hunk = rawLine.match(/^@@\s+-\d+(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/);
    if (hunk) {
      pushCurrent();
      newLine = Number(hunk[1]);
      continue;
    }

    if (rawLine.startsWith('\\')) {
      continue;
    }

    if (rawLine.startsWith('+')) {
      if (current && current.end + 1 === newLine) {
        current.end = newLine;
      } else {
        pushCurrent();
        current = { start: newLine, end: newLine };
      }
      newLine += 1;
      continue;
    }

    pushCurrent();

    if (!rawLine.startsWith('-')) {
      newLine += 1;
    }
  }

  pushCurrent();
  return ranges;
}

/**
 * Normaliza un fichero de una aportación para la sección de supervisión.
 * @param {object|string} file
 * @returns {{filename: string|null, ranges: Array<{start: number, end: number}>}}
 */
function normalizeAttentionFile(file) {
  if (typeof file === 'string') {
    return { filename: file, ranges: [] };
  }

  const filename = file?.filename || file?.path || null;
  const patch = file?.patch || file?.diff || '';
  return {
    filename,
    ranges: extractAddedRanges(patch).slice(0, MAX_RANGES_PER_FILE),
  };
}

/**
 * Construye la lista de aportaciones que requieren supervisión.
 * @param {Array<object>} contributions
 * @returns {{items: Array<object>, truncated: boolean}}
 */
function buildAttention(contributions) {
  const list = Array.isArray(contributions) ? contributions : [];
  const pending = list.filter((contribution) => contribution && contribution.origin !== 'human');
  const items = pending.slice(0, MAX_ATTENTION_ENTRIES).map((contribution) => {
    const sha = contribution.sha ? String(contribution.sha) : null;
    const files = Array.isArray(contribution.files)
      ? contribution.files.slice(0, MAX_FILES_PER_ATTENTION).map(normalizeAttentionFile)
      : [];

    return {
      sha,
      shortSha: sha ? sha.slice(0, 7) : null,
      author: resolveAuthorName(contribution.author),
      origin: normalizeOrigin(contribution.origin),
      rule: contribution.rule || null,
      reason: contribution.reason || '',
      files,
    };
  });

  return { items, truncated: pending.length > MAX_ATTENTION_ENTRIES };
}

/**
 * Normaliza el bloque de calidad para que siempre tenga una forma estable.
 * @param {object|undefined|null} quality
 * @returns {object}
 */
function normalizeQuality(quality) {
  const source = quality && typeof quality === 'object' ? quality : {};
  return {
    status: source.status || 'skipped',
    qualityGate: source.qualityGate || 'NONE',
    metrics: source.metrics && typeof source.metrics === 'object' ? source.metrics : {},
    issues: Array.isArray(source.issues) ? source.issues : [],
    thresholds: source.thresholds && typeof source.thresholds === 'object' ? source.thresholds : {},
    reasons: Array.isArray(source.reasons) ? source.reasons.filter(Boolean).map(String) : [],
  };
}

/**
 * Normaliza los metadatos de la entrega.
 * @param {object|undefined|null} delivery
 * @returns {object}
 */
function normalizeDelivery(delivery) {
  const source = delivery && typeof delivery === 'object' ? delivery : {};
  return {
    repository: source.repository || null,
    pullRequest: source.pullRequest || null,
    baseBranch: source.baseBranch || null,
    headBranch: source.headBranch || null,
    commitSha: source.commitSha || null,
  };
}

/**
 * Deduplica motivos conservando el orden original.
 * @param {Array<*>} reasons
 * @returns {string[]}
 */
function dedupeReasons(reasons) {
  const result = [];
  for (const reason of reasons) {
    const text = String(reason ?? '').trim();
    if (text && !result.includes(text)) {
      result.push(text);
    }
  }
  return result;
}

/**
 * Consolida autoría y calidad en el resultado único de la entrega.
 *
 * @param {object} [input]
 * @param {object} [input.authorship] - Salida de `detectAuthorship`.
 * @param {object} [input.quality] - Salida de `evaluateQuality` / `analyzeQuality`.
 * @param {number|string} [input.thresholdAi=50]
 * @param {boolean} [input.failOnThreshold=true]
 * @returns {object} Resultado estable para comentario, Status Check y outputs.
 */
function buildDeliveryResult({
  authorship = null,
  quality = null,
  thresholdAi = DEFAULT_AI_THRESHOLD,
  failOnThreshold = true,
} = {}) {
  const source = authorship && typeof authorship === 'object' ? authorship : {};
  const rawAuthorship =
    source.authorship && typeof source.authorship === 'object' ? source.authorship : source;
  const normalizedQuality = normalizeQuality(quality);
  const delivery = normalizeDelivery(source.delivery);

  const human = toCount(rawAuthorship.human);
  const ai = toCount(rawAuthorship.aiAssisted ?? rawAuthorship.ai ?? rawAuthorship['ai-assisted']);
  const unknown = toCount(rawAuthorship.unknown);
  const total = toCount(rawAuthorship.total) || human + ai + unknown;

  const rawPercentages = rawAuthorship.percentage || {};
  const percentages = {
    human: resolvePercentage(rawPercentages.human, human, total),
    ai: resolvePercentage(
      rawPercentages.aiAssisted ?? rawPercentages.ai ?? rawPercentages['ai-assisted'],
      ai,
      total,
    ),
    unknown: resolvePercentage(rawPercentages.unknown, unknown, total),
  };

  const rawLines = rawAuthorship.lines || {};
  const lines = {
    human: toCount(rawLines.human),
    ai: toCount(rawLines.aiAssisted ?? rawLines.ai ?? rawLines['ai-assisted']),
    unknown: toCount(rawLines.unknown),
    total: 0,
  };
  lines.total = toCount(rawLines.total) || lines.human + lines.ai + lines.unknown;

  const threshold = normalizeThreshold(
    thresholdAi,
    normalizeThreshold(source.thresholdAi, DEFAULT_AI_THRESHOLD),
  );
  const blockingThreshold = failOnThreshold !== false;
  const exceedsThreshold =
    Boolean(source.verdict?.exceedsThreshold) || (total > 0 && percentages.ai > threshold);

  const reasons = [];
  if (Array.isArray(source.verdict?.reasons)) {
    reasons.push(...source.verdict.reasons);
  }
  reasons.push(...normalizedQuality.reasons);

  if (unknown > 0 && !reasons.some((reason) => /desconocid|unknown/i.test(String(reason)))) {
    reasons.push(
      `Se han detectado ${unknown} aportación(es) con procedencia desconocida (UNKNOWN) que requieren auditoría.`,
    );
  }

  if (exceedsThreshold) {
    if (blockingThreshold) {
      if (!reasons.some((reason) => /umbral/i.test(String(reason)))) {
        reasons.push(
          `La entrega queda bloqueada: el porcentaje de código asistido por IA (${percentages.ai}%) supera el umbral configurado (${threshold}%).`,
        );
      }
    } else if (!reasons.some((reason) => /bloqueo.*desactivado/i.test(String(reason)))) {
      reasons.push('El umbral de IA se ha superado, pero el bloqueo por umbral está desactivado.');
    }
  }

  if (normalizedQuality.status === 'failed') {
    reasons.push('El Quality Gate ha fallado y bloquea la entrega.');
  }

  let status = 'passed';
  if (normalizedQuality.status === 'failed' || (exceedsThreshold && blockingThreshold)) {
    status = 'failed';
  } else if (unknown > 0 || normalizedQuality.status === 'warning') {
    status = 'warning';
  }

  const attention = buildAttention(source.contributions);
  // `attention` es un array (contrato `attention[]`); se expone también el
  // indicador de truncado. La propiedad del array es no enumerable para no
  // alterar comparaciones de arrays ni la serialización JSON, que ya incluye
  // `attentionTruncated`.
  Object.defineProperty(attention.items, 'truncated', {
    value: attention.truncated,
    enumerable: false,
    configurable: true,
  });

  return {
    status,
    reasons: dedupeReasons(reasons),
    authorship: {
      totals: { human, ai, unknown, total },
      percentages,
      lines,
    },
    quality: normalizedQuality,
    attention: attention.items,
    attentionTruncated: attention.truncated,
    delivery,
    thresholdAi: threshold,
    threshold: {
      value: threshold,
      detected: percentages.ai,
      exceeded: exceedsThreshold,
      enforced: blockingThreshold,
    },
    failOnThreshold: blockingThreshold,
  };
}

module.exports = {
  DEFAULT_AI_THRESHOLD,
  MAX_ATTENTION_ENTRIES,
  MAX_FILES_PER_ATTENTION,
  MAX_RANGES_PER_FILE,
  buildDeliveryResult,
  extractAddedRanges,
};
