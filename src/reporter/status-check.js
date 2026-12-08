/**
 * Publicación del Status Check de GitHub (HU02)
 *
 * Traduce el dictamen consolidado de la entrega a los estados admitidos por
 * `repos.createCommitStatus` y publica el check sobre el commit analizado.
 *
 * La publicación es informativa para HU02: si la API falla, se registra un
 * warning y la ejecución continúa para no dejar la PR sin comentario.
 */

const core = require('@actions/core');
const { redactSecrets } = require('../security/delivery-guard');

const DEFAULT_CONTEXT = 'AI Authorship & Quality Gate';
const MAX_DESCRIPTION_LENGTH = 140;

/**
 * Normaliza una descripción para el Status Check: sin saltos, sin secretos y
 * con un máximo de 140 caracteres.
 *
 * @param {*} value
 * @returns {string}
 */
function normalizeDescription(value) {
  const text = redactSecrets(String(value ?? ''))
    .replace(/\s+/g, ' ')
    .trim();

  return text.slice(0, MAX_DESCRIPTION_LENGTH);
}

/**
 * Resuelve el estado del Status Check a partir del resultado consolidado.
 *
 * `warning` se publica como `success` (la HU02 es informativa y no bloquea),
 * mientras que un resultado ausente o desconocido se resuelve como `failure`
 * siguiendo la política fail-closed del patrón de seguridad.
 *
 * @param {object} [result]
 * @returns {{state: 'success'|'failure'|'pending', description: string}}
 */
function resolveStatusCheck(result = {}) {
  const status = result && typeof result === 'object' ? result.status : null;
  const reasons = Array.isArray(result?.reasons) ? result.reasons : [];
  const firstReason = reasons.find((reason) => String(reason ?? '').trim() !== '');

  let state = 'failure';
  let base = 'No se pudo determinar el estado de la entrega.';

  if (status === 'passed') {
    state = 'success';
    base = 'Análisis completado: entrega aprobada.';
  } else if (status === 'warning') {
    state = 'success';
    base = 'Análisis completado con advertencias.';
  } else if (status === 'failed') {
    state = 'failure';
    base = 'Análisis bloqueado: revisa los motivos en el comentario de la PR.';
  } else if (status === 'pending') {
    state = 'pending';
    base = 'Análisis pendiente de resultados.';
  }

  const description = normalizeDescription(firstReason ? `${base} ${String(firstReason)}` : base);

  return { state, description };
}

/**
 * Publica el Status Check sobre el commit de la entrega.
 *
 * Nunca lanza una excepción: cualquier fallo de red o de configuración se
 * registra como warning y se devuelve `{ published: false }`.
 *
 * @param {object} client - Cliente Octokit autenticado.
 * @param {object} options
 * @param {string} options.owner
 * @param {string} options.repo
 * @param {string} options.sha
 * @param {object} options.result - Resultado de `buildDeliveryResult`.
 * @param {string} [options.context=DEFAULT_CONTEXT]
 * @returns {Promise<object>}
 */
async function publishStatusCheck(client, options = {}) {
  const { owner, repo, sha, result, context = DEFAULT_CONTEXT } = options;

  try {
    if (!owner || !repo || !sha) {
      throw new Error('El Status Check requiere owner, repo y sha.');
    }

    if (
      !client ||
      typeof client.rest !== 'object' ||
      typeof client.rest.repos?.createCommitStatus !== 'function'
    ) {
      throw new Error('Cliente de GitHub no válido: se requiere rest.repos.createCommitStatus.');
    }

    const resolved = resolveStatusCheck(result);
    const resolvedContext = context || DEFAULT_CONTEXT;
    const response = await client.rest.repos.createCommitStatus({
      owner,
      repo,
      sha,
      state: resolved.state,
      description: resolved.description,
      context: resolvedContext,
    });

    return {
      published: true,
      state: resolved.state,
      description: resolved.description,
      context: resolvedContext,
      id: response?.data?.id ?? null,
    };
  } catch (error) {
    const message = redactSecrets(error?.message || String(error));
    core.warning(`No se pudo publicar el Status Check: ${message}`);
    return { published: false, error: message };
  }
}

module.exports = {
  DEFAULT_CONTEXT,
  MAX_DESCRIPTION_LENGTH,
  normalizeDescription,
  resolveStatusCheck,
  publishStatusCheck,
};
