/**
 * Módulo consolidador del resultado de la entrega (HU02)
 *
 * Combina los resultados de autoría (HU01-T03) y calidad (HU01-T04) en un
 * contrato único y testeable sin llamadas de red.
 */

const MAX_ATTENTION_ENTRIES = 20;

/**
 * Extrae los rangos de líneas añadidas a partir de un patch en formato unified diff.
 * @param {string|null|undefined} patch
 * @returns {Array<{start: number, end: number}>}
 */
function extractAddedRangesFromPatch(patch) {
  if (typeof patch !== 'string' || patch.trim() === '') {
    return [];
  }

  const lines = patch.split('\n');
  const ranges = [];
  let currentNewLine = 0;
  let activeStart = null;
  let activeEnd = null;

  const flushRange = () => {
    if (activeStart !== null) {
      ranges.push({ start: activeStart, end: activeEnd });
      activeStart = null;
      activeEnd = null;
    }
  };

  for (const line of lines) {
    const hunkMatch = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunkMatch) {
      flushRange();
      currentNewLine = Number(hunkMatch[1]);
      continue;
    }

    if (currentNewLine === 0) {
      continue;
    }

    if (line.startsWith('+') && !line.startsWith('+++')) {
      if (activeStart === null) {
        activeStart = currentNewLine;
      }
      activeEnd = currentNewLine;
      currentNewLine += 1;
    } else if (line.startsWith('-') && !line.startsWith('---')) {
      flushRange();
    } else if (!line.startsWith('\\')) {
      flushRange();
      currentNewLine += 1;
    }
  }

  flushRange();
  return ranges;
}

/**
 * Normaliza las entradas que requieren supervisión (`origin !== 'human'`).
 * @param {Array<object>} contributions
 * @returns {{ attention: Array<object>, truncated: boolean }}
 */
function buildAttentionEntries(contributions) {
  if (!Array.isArray(contributions)) {
    return { attention: [], truncated: false };
  }

  const nonHuman = contributions.filter((c) => c && c.origin && c.origin !== 'human');
  const truncated = nonHuman.length > MAX_ATTENTION_ENTRIES;
  const sliced = nonHuman.slice(0, MAX_ATTENTION_ENTRIES);

  const attention = sliced.map((item) => {
    const sha = item.sha || '';
    const shortSha = sha ? String(sha).slice(0, 7) : '';
    const authorName =
      item.author?.name || item.author?.login || (typeof item.author === 'string' ? item.author : 'Desconocido');

    const files = Array.isArray(item.files)
      ? item.files.map((file) => ({
          filename: file?.filename || file?.path || 'archivo-desconocido',
          ranges: file?.patch ? extractAddedRangesFromPatch(file.patch) : [],
        }))
      : [];

    return {
      sha,
      shortSha,
      author: authorName,
      origin: item.origin,
      rule: item.rule || null,
      reason: item.reason || '',
      files,
    };
  });

  return { attention, truncated };
}

/**
 * Consolida el resultado completo de autoría y calidad de una entrega.
 *
 * @param {object} params
 * @param {object} [params.authorship] - Resultado de `detectAuthorship`.
 * @param {object} [params.quality] - Resultado de `evaluateQuality` / `analyzeQuality`.
 * @param {number|string} [params.thresholdAi] - Umbral máximo de IA configurado.
 * @param {boolean} [params.failOnThreshold=true] - Si superar el umbral falla la entrega.
 * @returns {object} Resultado consolidado de la entrega.
 */
function buildDeliveryResult({
  authorship = {},
  quality = { status: 'skipped', reasons: [] },
  thresholdAi,
  failOnThreshold = true,
} = {}) {
  const authorshipMetrics = authorship?.authorship || {};
  const verdict = authorship?.verdict || {};
  const resolvedThreshold =
    thresholdAi !== undefined && thresholdAi !== null
      ? Number(thresholdAi)
      : Number(authorship?.thresholdAi ?? 50);

  const totals = {
    human: Number(authorshipMetrics.human ?? 0),
    aiAssisted: Number(authorshipMetrics.aiAssisted ?? 0),
    unknown: Number(authorshipMetrics.unknown ?? 0),
    total: Number(authorshipMetrics.total ?? 0),
  };

  const percentages = authorshipMetrics.percentage || {
    human: 0,
    aiAssisted: 0,
    unknown: 0,
  };

  const lines = authorshipMetrics.lines || {
    human: 0,
    aiAssisted: 0,
    unknown: 0,
    total: 0,
  };

  const qualityStatus = quality?.status || 'skipped';
  const exceedsThreshold =
    Boolean(verdict.exceedsThreshold) ||
    (totals.total > 0 && Number(percentages.aiAssisted ?? 0) > resolvedThreshold);

  let status = 'passed';
  if (qualityStatus === 'failed' || (exceedsThreshold && failOnThreshold)) {
    status = 'failed';
  } else if (totals.unknown > 0 || qualityStatus === 'warning' || exceedsThreshold) {
    status = 'warning';
  }

  const reasons = [
    ...(Array.isArray(verdict.reasons) ? verdict.reasons : []),
    ...(Array.isArray(quality?.reasons) ? quality.reasons : []),
  ];

  const { attention, truncated } = buildAttentionEntries(authorship?.contributions);

  return {
    status,
    reasons,
    thresholdAi: resolvedThreshold,
    exceedsThreshold,
    authorship: {
      totals,
      percentages,
      lines,
    },
    quality: quality || { status: 'skipped', reasons: [] },
    attention,
    truncated,
    delivery: authorship?.delivery || {},
  };
}

module.exports = {
  MAX_ATTENTION_ENTRIES,
  extractAddedRangesFromPatch,
  buildDeliveryResult,
};
