/**
 * Mecanismos de seguridad del patrón PRDeliveryGuardPattern (HU02)
 *
 * El patrón agrupa las medidas de mitigación identificadas en el modelo DSM
 * `docs/p10/puml/security-dms.puml`:
 *
 * - `AuthorshipTrailerValidator`: contraste de tráilers Git con la lista
 *   configurada de agentes de IA y con el autor real del commit.
 * - `MergeGatePolicyEnforcer`: política fail-closed y autorización de revisores.
 * - `MarkdownCommentSanitizer`: escape de Markdown/HTML y truncado acotado.
 * - `TokenScopeAndRedactionGuard`: enmascarado de secretos en cualquier salida.
 *
 * Todas las funciones son puras para poder verificarlas con pruebas unitarias
 * sin red ni credenciales.
 */

/** Longitud máxima admitida por GitHub para el cuerpo de un comentario. */
const MAX_COMMENT_LENGTH = 65536;

/** Patrones de secretos que nunca deben aparecer en logs ni comentarios. */
const SECRET_PATTERNS = Object.freeze([
  /gh[pousr]_[A-Za-z0-9]{8,}/g,
  /github_pat_[A-Za-z0-9_]{8,}/g,
]);

/** Identidades de herramientas de IA reconocidas por el clasificador. */
const AI_AGENT_PATTERNS = Object.freeze([
  /copilot/i,
  /chatgpt/i,
  /openai/i,
  /claude/i,
  /anthropic/i,
  /cursor/i,
  /tabnine/i,
  /codeium/i,
  /gemini/i,
  /windsurf/i,
]);

const AI_TRAILER_KEYS = Object.freeze([/^ai-assisted$/i, /^generated-by$/i, /^assisted-by$/i]);

/**
 * Sustituye cualquier patrón de secreto por una marca segura.
 * Acepta cadenas, arrays y objetos para poder sanear también payloads.
 *
 * @param {*} payload
 * @returns {*}
 */
function redactSecrets(payload) {
  if (typeof payload === 'string') {
    return SECRET_PATTERNS.reduce((text, pattern) => text.replace(pattern, '[REDACTED]'), payload);
  }

  if (Array.isArray(payload)) {
    return payload.map((item) => redactSecrets(item));
  }

  if (payload && typeof payload === 'object') {
    const redacted = {};
    for (const [key, value] of Object.entries(payload)) {
      redacted[key] = redactSecrets(value);
    }
    return redacted;
  }

  return payload;
}

/**
 * Escapa Markdown y HTML de un texto no fiable.
 *
 * Neutraliza tablas (`|`), bloques de código (backticks), enlaces e imágenes
 * Markdown y etiquetas HTML. Convierte saltos de línea en espacios para que el
 * valor pueda usarse dentro de una tabla o de una lista.
 *
 * @param {*} rawText
 * @returns {string}
 */
function escapeMarkdownAndHtml(rawText) {
  const text = redactSecrets(String(rawText ?? ''))
    .replace(/\r?\n/g, ' ')
    .replace(/[\t\f\v]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\\/g, '&#92;')
    .replace(/`/g, '&#96;')
    .replace(/\|/g, '\\|')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/!/g, '\\!');
}

/**
 * Trunca un Markdown respetando el límite máximo e incluyendo un aviso visible.
 *
 * @param {*} markdown
 * @param {number} [maxLen=MAX_COMMENT_LENGTH]
 * @param {object} [options]
 * @param {string} [options.notice]
 * @returns {string}
 */
function truncateSafely(markdown, maxLen = MAX_COMMENT_LENGTH, options = {}) {
  const text = String(markdown ?? '');
  const parsedMax = Number(maxLen);
  const limit =
    Number.isFinite(parsedMax) && parsedMax > 0 ? Math.floor(parsedMax) : MAX_COMMENT_LENGTH;

  if (text.length <= limit) {
    return text;
  }

  const notice =
    options.notice ||
    '\n\n> ⚠️ Contenido truncado: el informe supera el tamaño máximo permitido. Revisa la PR completa para ver todos los detalles.';

  if (notice.length >= limit) {
    return notice.slice(0, limit);
  }

  const budget = limit - notice.length;
  let cut = text.slice(0, budget);
  const lastBreak = Math.max(cut.lastIndexOf('\n'), cut.lastIndexOf(' '));

  if (lastBreak > Math.floor(budget * 0.5)) {
    cut = cut.slice(0, lastBreak);
  }

  return `${cut}${notice}`.slice(0, limit);
}

/**
 * Normaliza una identidad a claves comparables (nombre, email y login).
 *
 * @param {object|string|null|undefined} identity
 * @returns {string[]}
 */
function identityKeys(identity) {
  if (!identity) {
    return [];
  }

  if (typeof identity === 'string') {
    const value = identity.trim().toLowerCase();
    return value ? [value] : [];
  }

  return [identity.name, identity.email, identity.login]
    .filter((value) => value !== undefined && value !== null && String(value).trim() !== '')
    .map((value) => String(value).trim().toLowerCase());
}

/**
 * Indica si dos identidades corresponden a la misma persona.
 *
 * @param {object|string} left
 * @param {object|string} right
 * @returns {boolean}
 */
function sameIdentity(left, right) {
  const leftKeys = identityKeys(left);
  const rightKeys = identityKeys(right);
  return leftKeys.some((key) => rightKeys.includes(key));
}

/**
 * Normaliza el nombre de un agente de IA para compararlo con la lista.
 *
 * @param {object|string} agent
 * @returns {string}
 */
function normalizeAgent(agent) {
  if (agent && typeof agent === 'object') {
    return `${agent.name || ''} ${agent.email || ''} ${agent.login || ''}`
      .replace(/[<>\s]+/g, ' ')
      .trim()
      .toLowerCase();
  }
  return String(agent ?? '')
    .trim()
    .toLowerCase();
}

/**
 * Comprueba si un agente declarado está en la lista configurada.
 *
 * @param {string} claimed
 * @param {string[]} configured
 * @returns {boolean}
 */
function isConfiguredAgent(claimed, configured) {
  const value = normalizeAgent(claimed);
  if (!value) {
    return false;
  }

  return configured.some((agent) => {
    const normalized = normalizeAgent(agent);
    return normalized.length > 0 && (value.includes(normalized) || normalized.includes(value));
  });
}

/**
 * Extrae los tráilers de un mensaje de commit.
 *
 * @param {string} message
 * @returns {Object<string, string[]>}
 */
function parseTrailers(message) {
  const trailers = {};
  for (const line of String(message || '').split(/\r?\n/)) {
    const match = line.match(/^([A-Za-z0-9-]+):\s*(.*)$/);
    if (match) {
      const key = match[1].toLowerCase();
      (trailers[key] ||= []).push(match[2].trim());
    }
  }
  return trailers;
}

/**
 * Valida que los tráilers de IA de un commit estén respaldados por la lista de
 * agentes configurada y por la identidad real del autor. Detecta la
 * suplantación de tráilers (ST1_TrailerSpoofingTest).
 *
 * @param {object} [commit]
 * @param {object} [options]
 * @param {Array<object|string>} [options.aiAgents]
 * @param {Array<object|string>} [options.aiAgentList] - Alias de `aiAgents`.
 * @returns {{hasAiTrailer: boolean, spoofed: boolean, claimedAgents: string[], reasons: string[], origin: string}}
 */
function validateCommitTrailers(commit = {}, options = {}) {
  const configured = Array.isArray(options.aiAgents)
    ? options.aiAgents
    : Array.isArray(options.aiAgentList)
      ? options.aiAgentList
      : [];

  const message = String(commit?.message ?? commit?.commit?.message ?? '');
  const author = commit?.author ?? commit?.commit?.author ?? {};
  const authorText = normalizeAgent(author);
  const trailers = parseTrailers(message);
  const claimedAgents = [];

  for (const [key, values] of Object.entries(trailers)) {
    const isAiKey = AI_TRAILER_KEYS.some((pattern) => pattern.test(key));

    for (const value of values) {
      const isCoAuthor = key === 'co-authored-by' && AI_AGENT_PATTERNS.some((p) => p.test(value));
      if (isAiKey || isCoAuthor) {
        claimedAgents.push(value);
      }
    }
  }

  const uniqueAgents = [...new Set(claimedAgents)];
  const authorIsAi = AI_AGENT_PATTERNS.some((pattern) => pattern.test(authorText));
  const unauthorizedClaims = uniqueAgents.filter((agent) => !isConfiguredAgent(agent, configured));
  const authorAuthorized = authorIsAi && isConfiguredAgent(authorText, configured);
  const reasons = [];

  if (unauthorizedClaims.length > 0) {
    reasons.push(
      `Tráiler de IA no respaldado por la lista de agentes configurada: ${unauthorizedClaims.join(', ')}.`,
    );
  }

  if (authorIsAi && !authorAuthorized) {
    reasons.push(
      'La identidad del autor declara una herramienta de IA que no está en la lista configurada.',
    );
  }

  if (uniqueAgents.length > 0 && configured.length === 0) {
    reasons.push('No hay lista de agentes de IA configurada para contrastar los tráilers.');
  }

  const spoofed = unauthorizedClaims.length > 0 || (authorIsAi && !authorAuthorized);
  const hasAiTrailer = uniqueAgents.length > 0 || authorIsAi;

  return {
    hasAiTrailer,
    spoofed,
    claimedAgents: uniqueAgents,
    reasons,
    origin: hasAiTrailer ? 'ai_assisted' : 'human',
  };
}

/**
 * Aplica la política fail-closed de aprobación de merges (ST2).
 *
 * Solo un revisor humano autorizado, distinto del autor, puede aprobar una
 * entrega y nunca mientras queden líneas de IA pendientes de revisión. Ante
 * datos inválidos o incompletos se deniega la aprobación.
 *
 * @param {object} [input]
 * @param {number} [input.pendingAiLines=0]
 * @param {object|string|null} [input.reviewer]
 * @param {object|string|null} [input.author]
 * @param {Array<object|string>} [input.authorizedReviewers]
 * @returns {boolean}
 */
function canApproveMerge({
  pendingAiLines = 0,
  reviewer = null,
  author = null,
  authorizedReviewers = [],
} = {}) {
  const pending = Number(pendingAiLines);

  if (!Number.isFinite(pending) || pending > 0) {
    return false;
  }

  if (!reviewer || !Array.isArray(authorizedReviewers) || authorizedReviewers.length === 0) {
    return false;
  }

  if (author && sameIdentity(reviewer, author)) {
    return false;
  }

  return authorizedReviewers.some((authorized) => sameIdentity(reviewer, authorized));
}

module.exports = {
  MAX_COMMENT_LENGTH,
  SECRET_PATTERNS,
  redactSecrets,
  escapeMarkdownAndHtml,
  truncateSafely,
  identityKeys,
  sameIdentity,
  parseTrailers,
  validateCommitTrailers,
  canApproveMerge,
};
