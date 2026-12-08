/**
 * Módulo de publicación de Status Check en GitHub (HU02)
 *
 * Traduce el resultado consolidado de la entrega al formato de Commit Status
 * de GitHub sin bloquear la ejecución si la llamada de red falla.
 */

const core = require('@actions/core');

const DEFAULT_STATUS_CONTEXT = 'AI Authorship & Quality Gate';
const MAX_DESCRIPTION_LENGTH = 140;

/**
 * Normaliza la descripción a una sola línea de máximo 140 caracteres.
 * @param {string} text
 * @returns {string}
 */
function formatDescription(text) {
  const singleLine = String(text || '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (singleLine.length <= MAX_DESCRIPTION_LENGTH) {
    return singleLine;
  }
  return `${singleLine.slice(0, MAX_DESCRIPTION_LENGTH - 3)}...`;
}

/**
 * Resuelve el estado y descripción del Status Check a partir de `buildDeliveryResult`.
 * @param {object} result
 * @returns {{ state: 'success'|'failure'|'pending', description: string }}
 */
function resolveStatusCheck(result = {}) {
  const status = result.status || 'passed';
  const pct = result.authorship?.percentages || {};
  const reasons = Array.isArray(result.reasons) ? result.reasons : [];

  let state = 'success';
  let rawDescription = `Aprobado (Humano: ${pct.human ?? 0}%, IA: ${pct.aiAssisted ?? 0}%)`;

  if (status === 'failed') {
    state = 'failure';
    rawDescription = reasons[0]
      ? `Bloqueado: ${reasons[0]}`
      : 'Entrega bloqueada por reglas de autoría o calidad.';
  } else if (status === 'warning') {
    state = 'pending';
    rawDescription = reasons[0]
      ? `Requiere supervisión: ${reasons[0]}`
      : 'Entrega pendiente de supervisión.';
  }

  return {
    state,
    description: formatDescription(rawDescription),
  };
}

/**
 * Publica el Status Check en GitHub sobre el commit indicado.
 * Nunca lanza excepción si falla la API: registra `core.warning` y continúa.
 *
 * @param {object} client - Instancia autenticada de Octokit.
 * @param {object} params
 * @param {string} params.owner
 * @param {string} params.repo
 * @param {string} params.sha
 * @param {object} params.result
 * @param {string} [params.context]
 * @returns {Promise<{ published: boolean, state: string, description: string }>}
 */
async function publishStatusCheck(
  client,
  { owner, repo, sha, result, context = DEFAULT_STATUS_CONTEXT } = {},
) {
  const { state, description } = resolveStatusCheck(result);

  try {
    const createCommitStatus = client?.rest?.repos?.createCommitStatus;
    if (typeof createCommitStatus !== 'function') {
      throw new Error('Cliente Octokit sin soporte para repos.createCommitStatus.');
    }

    await createCommitStatus({
      owner,
      repo,
      sha,
      state,
      description,
      context,
    });

    return { published: true, state, description };
  } catch (error) {
    core.warning(`No se pudo publicar el Status Check (${context}): ${error.message}`);
    return { published: false, state, description, error: error.message };
  }
}

module.exports = {
  DEFAULT_STATUS_CONTEXT,
  resolveStatusCheck,
  publishStatusCheck,
};
