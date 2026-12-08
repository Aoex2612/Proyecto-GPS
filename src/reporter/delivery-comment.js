/**
 * Render del comentario de resultado de la entrega (HU02)
 *
 * Genera el Markdown visible en la Pull Request con el dictamen consolidado,
 * el desglose de autoría, el umbral de IA, el Quality Gate y las secciones que
 * requieren supervisión. Todo el contenido no fiable se escapa con
 * `escapeMarkdownAndHtml` y el resultado se acota a `MAX_COMMENT_LENGTH`
 * conservando el marcador de idempotencia de `pr-notifier`.
 */

const { REPORT_MARKER } = require('./pr-notifier');
const {
  MAX_COMMENT_LENGTH,
  escapeMarkdownAndHtml,
  redactSecrets,
  truncateSafely,
} = require('../security/delivery-guard');

const STATUS_LABELS = Object.freeze({
  passed: '🟢 Aprobado',
  warning: '🟡 Advertencia',
  failed: '🔴 Bloqueado',
});

const QUALITY_STATUS_LABELS = Object.freeze({
  passed: '✅ passed',
  warning: '⚠️ warning',
  failed: '❌ failed',
  skipped: '⏭️ skipped',
});

/**
 * Escapa un valor para usarlo dentro de una tabla o de una lista.
 * @param {*} value
 * @returns {string}
 */
function inline(value) {
  return escapeMarkdownAndHtml(value);
}

/**
 * Envuelve un valor escapado en un code span seguro.
 * @param {*} value
 * @returns {string}
 */
function code(value) {
  return `\`${escapeMarkdownAndHtml(value)}\``;
}

/**
 * Formatea un porcentaje.
 * @param {*} value
 * @returns {string}
 */
function formatPercent(value) {
  const parsed = Number(value);
  return `${Number.isFinite(parsed) ? parsed.toFixed(1) : '0.0'}%`;
}

/**
 * Calcula el porcentaje de líneas.
 * @param {number} part
 * @param {number} total
 * @returns {string}
 */
function formatLinePercent(part, total) {
  if (!Number.isFinite(total) || total <= 0) {
    return '0.0%';
  }
  return formatPercent((part / total) * 100);
}

/**
 * Construye la etiqueta de origen de una aportación.
 * @param {string} origin
 * @returns {string}
 */
function originLabel(origin) {
  return origin === 'unknown' ? 'Desconocido' : 'IA';
}

/**
 * Añade la tabla de autoría si hay datos.
 * @param {string[]} lines
 * @param {object} result
 * @returns {void}
 */
function appendAuthorshipTable(lines, result) {
  const totals = result.authorship?.totals || {};
  const percentages = result.authorship?.percentages || {};
  const lineStats = result.authorship?.lines || {};
  const total = Number(totals.total) || 0;

  if (total === 0) {
    lines.push(
      'ℹ️ Sin aportaciones detectadas en esta entrega: no hay tabla de autoría que mostrar.',
    );
    lines.push('');
    return;
  }

  lines.push('### 📊 Desglose de autoría');
  lines.push('');
  lines.push('| Origen | Commits | % Commits | Líneas | % Líneas |');
  lines.push('| :--- | ---: | ---: | ---: | ---: |');
  lines.push(
    `| Humano | ${Number(totals.human) || 0} | ${formatPercent(percentages.human)} | ${
      Number(lineStats.human) || 0
    } | ${formatLinePercent(Number(lineStats.human) || 0, Number(lineStats.total) || 0)} |`,
  );
  lines.push(
    `| Asistido por IA | ${Number(totals.ai) || 0} | ${formatPercent(percentages.ai)} | ${
      Number(lineStats.ai) || 0
    } | ${formatLinePercent(Number(lineStats.ai) || 0, Number(lineStats.total) || 0)} |`,
  );
  lines.push(
    `| Desconocido | ${Number(totals.unknown) || 0} | ${formatPercent(percentages.unknown)} | ${
      Number(lineStats.unknown) || 0
    } | ${formatLinePercent(Number(lineStats.unknown) || 0, Number(lineStats.total) || 0)} |`,
  );
  lines.push(
    `| **Total** | ${total} | 100.0% | ${Number(lineStats.total) || 0} | ${formatLinePercent(
      Number(lineStats.total) || 0,
      Number(lineStats.total) || 0,
    )} |`,
  );
  lines.push('');
}

/**
 * Añade la comparación con el umbral de IA.
 * @param {string[]} lines
 * @param {object} result
 * @returns {void}
 */
function appendThreshold(lines, result) {
  const threshold = result.threshold || {};
  const value = Number(threshold.value ?? result.thresholdAi) || 0;
  const detected = Number(threshold.detected) || 0;
  const exceeded = Boolean(threshold.exceeded);
  const enforced = threshold.enforced !== false;

  lines.push('### 🎯 Umbral de IA');
  lines.push('');
  lines.push(`- **Umbral configurado:** ${formatPercent(value)}`);
  lines.push(`- **IA detectada:** ${formatPercent(detected)}`);
  lines.push(
    `- **Veredicto:** ${
      exceeded ? 'Umbral superado' : 'Dentro del umbral'
    }${exceeded && !enforced ? ' (bloqueo desactivado)' : ''}`,
  );
  lines.push('');
}

/**
 * Añade el estado del Quality Gate y sus motivos.
 * @param {string[]} lines
 * @param {object} result
 * @returns {void}
 */
function appendQuality(lines, result) {
  const quality = result.quality || {};
  const status = quality.status || 'skipped';
  const reasons = Array.isArray(quality.reasons) ? quality.reasons : [];

  lines.push('### 🛡️ Quality Gate');
  lines.push('');
  lines.push(`- **Estado:** ${QUALITY_STATUS_LABELS[status] || inline(status)}`);
  lines.push(`- **Quality Gate:** ${code(quality.qualityGate || 'NONE')}`);

  if (reasons.length > 0) {
    lines.push('- **Motivos:**');
    for (const reason of reasons) {
      lines.push(`  - ${inline(reason)}`);
    }
  } else {
    lines.push('- **Motivos:** sin incidencias registradas.');
  }
  lines.push('');
}

/**
 * Añade las aportaciones que requieren supervisión con sus rangos.
 * @param {string[]} lines
 * @param {object} result
 * @returns {void}
 */
function appendAttention(lines, result) {
  const attention = Array.isArray(result.attention) ? result.attention : [];
  const truncated = Boolean(result.attentionTruncated || attention.truncated);

  lines.push('### 🔎 Requiere supervisión');
  lines.push('');

  if (attention.length === 0) {
    lines.push('Sin secciones pendientes.');
    lines.push('');
    return;
  }

  for (const entry of attention) {
    const sha = entry.shortSha || entry.sha || '-';
    const reason = entry.reason ? ` — ${inline(entry.reason)}` : '';
    lines.push(
      `- ${code(sha)} · **${inline(entry.author || 'Desconocido')}** · ${originLabel(
        entry.origin,
      )} · ${code(entry.rule || 'sin-regla')}${reason}`,
    );

    const files = Array.isArray(entry.files) ? entry.files : [];
    if (files.length === 0) {
      lines.push('  - (sin archivos asociados)');
      continue;
    }

    for (const file of files) {
      const filename = file.filename || '(archivo no disponible)';
      const ranges = Array.isArray(file.ranges) ? file.ranges : [];
      if (ranges.length === 0) {
        lines.push(`  - ${code(filename)}`);
        continue;
      }

      const label = ranges
        .map((range) => `L${Number(range.start) || 0}-L${Number(range.end) || 0}`)
        .join(', ');
      lines.push(`  - ${code(`${filename}:${label}`)}`);
    }
  }

  if (truncated) {
    lines.push('');
    lines.push('> ⚠️ Se muestran solo las primeras 20 aportaciones que requieren supervisión.');
  }
  lines.push('');
}

/**
 * Añade los motivos del dictamen y explica el bloqueo si existe.
 * @param {string[]} lines
 * @param {object} result
 * @returns {void}
 */
function appendReasons(lines, result) {
  const reasons = Array.isArray(result.reasons) ? result.reasons : [];

  lines.push('### 📋 Motivos del dictamen');
  lines.push('');

  if (result.status === 'failed') {
    lines.push('La entrega queda **bloqueada**. Motivos:');
    lines.push('');
  } else if (result.status === 'warning') {
    lines.push('La entrega requiere revisión, pero no está bloqueada. Motivos:');
    lines.push('');
  }

  if (reasons.length === 0) {
    lines.push(
      result.status === 'passed'
        ? 'Sin motivos adicionales: la entrega cumple las reglas configuradas.'
        : 'El estado consolidado no incluye motivos detallados.',
    );
  } else {
    for (const reason of reasons) {
      lines.push(`- ${inline(reason)}`);
    }
  }
  lines.push('');
}

/**
 * Indica si no hay ningún dato útil que mostrar.
 * @param {object} result
 * @returns {boolean}
 */
function hasNoData(result) {
  const totals = result.authorship?.totals || {};
  const quality = result.quality || {};
  const attention = Array.isArray(result.attention) ? result.attention : [];
  const reasons = Array.isArray(result.reasons) ? result.reasons : [];
  const qualityHasData = quality.status && quality.status !== 'skipped';

  return (
    (Number(totals.total) || 0) === 0 &&
    attention.length === 0 &&
    !qualityHasData &&
    reasons.length === 0
  );
}

/**
 * Renderiza el comentario visible de la entrega.
 *
 * @param {object} [result] - Resultado de `buildDeliveryResult`.
 * @returns {string} Markdown listo para publicar, con `REPORT_MARKER`.
 */
function renderDeliveryComment(result = {}) {
  const safeResult = result && typeof result === 'object' ? result : {};
  const status = STATUS_LABELS[safeResult.status] || inline(safeResult.status || 'pending');
  const delivery = safeResult.delivery || {};
  const lines = [];

  lines.push('## 🧾 Resultado del análisis de la entrega');
  lines.push('');
  lines.push(`> **Estado global:** ${status}`);
  lines.push('');

  const context = [];
  if (delivery.repository) {
    context.push(`**Repositorio:** ${code(delivery.repository)}`);
  }
  if (delivery.pullRequest) {
    context.push(`**PR #${inline(delivery.pullRequest)}**`);
  }
  if (delivery.baseBranch && delivery.headBranch) {
    context.push(`**Ramas:** ${code(delivery.headBranch)} ➔ ${code(delivery.baseBranch)}`);
  }
  if (context.length > 0) {
    lines.push(context.join(' | '));
    lines.push('');
  }

  if (hasNoData(safeResult)) {
    lines.push('ℹ️ No hay datos suficientes para analizar esta entrega.');
    lines.push('');
  } else {
    appendAuthorshipTable(lines, safeResult);
    appendThreshold(lines, safeResult);
    appendQuality(lines, safeResult);
    appendAttention(lines, safeResult);
    appendReasons(lines, safeResult);
  }

  const maxContentLength = MAX_COMMENT_LENGTH - REPORT_MARKER.length - 2;
  let body = redactSecrets(lines.join('\n')).trim();

  if (body.length > maxContentLength) {
    body = truncateSafely(body, maxContentLength);
  }

  return `${body}\n\n${REPORT_MARKER}`;
}

module.exports = {
  renderDeliveryComment,
};
