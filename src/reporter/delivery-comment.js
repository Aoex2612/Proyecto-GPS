/**
 * Módulo de renderizado del comentario de resumen de entrega (HU02)
 *
 * Reutiliza `formatMarkdownReport` de `authorship-report.js` y `REPORT_MARKER`
 * de `pr-notifier.js` para evitar duplicar tablas o marcas de idempotencia.
 */

const { formatMarkdownReport } = require('./authorship-report');
const { REPORT_MARKER } = require('./pr-notifier');

/**
 * Neutraliza saltos de línea, pipes (`|`) y backticks en texto no fiable
 * (como mensajes de commit) para no romper tablas o bloques Markdown.
 * @param {*} text
 * @returns {string}
 */
function sanitizeMarkdownText(text) {
  if (typeof text !== 'string' || text.length === 0) {
    return '';
  }
  return text
    .replace(/\r?\n+/g, ' ')
    .replace(/\|/g, '\\|')
    .replace(/`/g, "'")
    .trim();
}

/**
 * Formatea la etiqueta de estado global.
 * @param {string} status
 * @returns {string}
 */
function formatGlobalStatus(status) {
  if (status === 'failed') {
    return '🔴 FAILED — Entrega bloqueada';
  }
  if (status === 'warning') {
    return '🟡 WARNING — Requiere supervisión';
  }
  return '🟢 PASSED — Aprobado';
}

/**
 * Formatea los archivos y rangos de líneas de una entrada de atención.
 * @param {Array<object>} files
 * @returns {string}
 */
function formatAttentionFiles(files) {
  if (!Array.isArray(files) || files.length === 0) {
    return 'Sin archivos asociados';
  }

  return files
    .map((file) => {
      const name = sanitizeMarkdownText(file.filename || 'archivo');
      if (!Array.isArray(file.ranges) || file.ranges.length === 0) {
        return `\`${name}\``;
      }
      const rangeLabels = file.ranges.map((r) => `\`${name}:L${r.start}-L${r.end}\``);
      return rangeLabels.join(', ');
    })
    .join(', ');
}

/**
 * Renderiza el comentario completo en Markdown para una Pull Request.
 *
 * @param {object} result - Resultado consolidado emitido por `buildDeliveryResult`.
 * @returns {string} Markdown completo incluyendo `REPORT_MARKER`.
 */
function renderDeliveryComment(result = {}) {
  const status = result.status || 'passed';
  const totals = result.authorship?.totals || {};
  const percentages = result.authorship?.percentages || {};
  const lines = result.authorship?.lines || {};
  const quality = result.quality || { status: 'skipped', reasons: [] };
  const reasons = Array.isArray(result.reasons) ? result.reasons : [];
  const attention = Array.isArray(result.attention) ? result.attention : [];
  const totalCommits = Number(totals.total ?? 0);

  const out = [];
  out.push('## 📦 Resumen de la Entrega');
  out.push('');
  out.push(`> **Estado global:** ${formatGlobalStatus(status)}`);
  out.push('');

  if (totalCommits === 0) {
    out.push('ℹ️ *Sin aportaciones detectadas en esta entrega.*');
    out.push('');
    out.push(REPORT_MARKER);
    return out.join('\n');
  }

  // Reutilizamos formatMarkdownReport para la tabla cuantitativa y umbral de IA
  const authorshipMarkdown = formatMarkdownReport(
    {
      delivery: result.delivery || {},
      authorship: {
        human: totals.human ?? 0,
        aiAssisted: totals.aiAssisted ?? 0,
        unknown: totals.unknown ?? 0,
        total: totalCommits,
        percentage: percentages,
        lines,
      },
      verdict: {
        status: status === 'passed' ? 'passed' : 'review_required',
        exceedsThreshold: Boolean(result.exceedsThreshold),
        reasons: [],
      },
      thresholdAi: result.thresholdAi ?? 50,
      contributions: [],
    },
    { includeDetails: false, includeAuthorBreakdown: false },
  );

  out.push(authorshipMarkdown);
  out.push('');

  // Sección Quality Gate
  out.push('### 🛡️ Quality Gate');
  out.push('');
  out.push(`- **Estado:** \`${quality.status || 'skipped'}\``);
  if (Array.isArray(quality.reasons) && quality.reasons.length > 0) {
    for (const qReason of quality.reasons) {
      out.push(`- ${sanitizeMarkdownText(qReason)}`);
    }
  }
  out.push('');

  // Sección Requiere supervisión
  out.push('### 🔍 Requiere supervisión');
  out.push('');
  if (attention.length === 0) {
    out.push('✅ Sin secciones pendientes.');
  } else {
    for (const item of attention) {
      const shaLabel = item.shortSha ? `\`${item.shortSha}\`` : '`-`';
      const authorLabel = sanitizeMarkdownText(item.author || 'Desconocido');
      const originLabel = sanitizeMarkdownText(item.origin || 'unknown');
      const reasonLabel = sanitizeMarkdownText(item.reason || '-');
      const filesLabel = formatAttentionFiles(item.files);
      out.push(
        `- ${shaLabel} (${authorLabel}, **${originLabel}**): ${filesLabel} — ${reasonLabel}`,
      );
    }
    if (result.truncated) {
      out.push('- *...lista truncada a las primeras 20 aportaciones.*');
    }
  }
  out.push('');

  // Sección Motivos del dictamen
  out.push('### 📋 Motivos del dictamen');
  out.push('');
  if (status === 'failed') {
    out.push('⛔ **Entrega bloqueada** por incumplir los criterios configurados:');
  }
  if (reasons.length === 0) {
    out.push('- Sin incidencias detectadas.');
  } else {
    for (const reason of reasons) {
      out.push(`- ${sanitizeMarkdownText(reason)}`);
    }
  }
  out.push('');
  out.push(REPORT_MARKER);

  return out.join('\n');
}

module.exports = {
  sanitizeMarkdownText,
  renderDeliveryComment,
};
