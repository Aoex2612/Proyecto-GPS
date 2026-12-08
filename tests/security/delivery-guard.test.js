/**
 * Tests de las propiedades de seguridad del patrón PRDeliveryGuardPattern.
 *
 * Mapean las pruebas ST1-ST5 del modelo DSM:
 * - ST1: suplantación de tráilers Git.
 * - ST2: política fail-closed y autorización de revisores.
 * - ST3: inyección de Markdown/HTML.
 * - ST4: fuga de secretos.
 * - ST5: truncado seguro de diffs masivos.
 */

const {
  MAX_COMMENT_LENGTH,
  canApproveMerge,
  escapeMarkdownAndHtml,
  redactSecrets,
  truncateSafely,
  validateCommitTrailers,
} = require('../../src/security/delivery-guard');

describe('SP1_AuthorshipIntegrity - ST1_TrailerSpoofingTest', () => {
  test('acepta un tráiler de IA respaldado por la lista configurada', () => {
    const result = validateCommitTrailers(
      {
        message: 'feat: helper\n\nCo-authored-by: GitHub Copilot <copilot@github.com>',
        author: { name: 'Ana', email: 'ana@example.com' },
      },
      { aiAgents: ['GitHub Copilot'] },
    );

    expect(result.hasAiTrailer).toBe(true);
    expect(result.spoofed).toBe(false);
    expect(result.claimedAgents).toEqual(['GitHub Copilot <copilot@github.com>']);
  });

  test('marca como suplantado un tráiler que no está en la lista de agentes', () => {
    const result = validateCommitTrailers(
      {
        message: 'feat: helper\n\nCo-authored-by: ChatGPT <chatgpt@openai.com>',
      },
      { aiAgents: ['GitHub Copilot'] },
    );

    expect(result.spoofed).toBe(true);
    expect(result.reasons.join(' ')).toMatch(/no respaldado/i);
  });

  test('marca como suplantada una identidad de IA no configurada', () => {
    const result = validateCommitTrailers(
      {
        message: 'feat: sin trailers',
        author: { name: 'GitHub Copilot', email: 'copilot@github.com' },
      },
      { aiAgents: ['Claude'] },
    );

    expect(result.hasAiTrailer).toBe(true);
    expect(result.spoofed).toBe(true);
  });

  test('aplica fail-closed si hay tráilers de IA pero no lista configurada', () => {
    const result = validateCommitTrailers({
      message: 'feat: helper\n\nGenerated-by: GitHub Copilot',
    });

    expect(result.spoofed).toBe(true);
    expect(result.reasons.join(' ')).toMatch(/No hay lista/i);
  });
});

describe('SP2_FailClosedAndAuthz - ST2_FailClosedAndAuthzTest', () => {
  test('permite aprobar solo a un revisor autorizado distinto del autor', () => {
    expect(
      canApproveMerge({
        pendingAiLines: 0,
        reviewer: { login: 'revisor' },
        author: { login: 'autor' },
        authorizedReviewers: [{ login: 'revisor' }],
      }),
    ).toBe(true);
  });

  test('deniega la aprobación si quedan líneas de IA pendientes', () => {
    expect(
      canApproveMerge({
        pendingAiLines: 1,
        reviewer: { login: 'revisor' },
        author: { login: 'autor' },
        authorizedReviewers: [{ login: 'revisor' }],
      }),
    ).toBe(false);
  });

  test('deniega la autoaprobación del autor', () => {
    expect(
      canApproveMerge({
        pendingAiLines: 0,
        reviewer: { login: 'autor' },
        author: { login: 'autor' },
        authorizedReviewers: [{ login: 'autor' }],
      }),
    ).toBe(false);
  });

  test('deniega la aprobación sin revisor o sin lista de autorizados', () => {
    expect(
      canApproveMerge({
        pendingAiLines: 0,
        reviewer: null,
        author: { login: 'autor' },
        authorizedReviewers: [{ login: 'revisor' }],
      }),
    ).toBe(false);

    expect(
      canApproveMerge({
        pendingAiLines: 0,
        reviewer: { login: 'revisor' },
        author: { login: 'autor' },
        authorizedReviewers: [],
      }),
    ).toBe(false);
  });

  test('deniega la aprobación ante datos inválidos (fail-closed)', () => {
    expect(
      canApproveMerge({
        pendingAiLines: 'desconocido',
        reviewer: { login: 'revisor' },
        author: { login: 'autor' },
        authorizedReviewers: [{ login: 'revisor' }],
      }),
    ).toBe(false);
  });
});

describe('SP3_OutputSanitization - ST3_MarkdownInjectionTest', () => {
  test('neutraliza HTML, tablas, backticks y enlaces Markdown', () => {
    const escaped = escapeMarkdownAndHtml(
      'valor | `code` <script>alert(1)</script> [click](javascript:alert(2)) ![img](x)',
    );

    expect(escaped).not.toContain('<script>');
    expect(escaped).not.toContain('](javascript:');
    expect(escaped).not.toContain('`');
    expect(escaped).toContain('&lt;script&gt;');
    expect(escaped).toContain('\\|');
    expect(escaped).toContain('\\[');
  });

  test('elimina saltos de línea para no romper filas de tabla', () => {
    expect(escapeMarkdownAndHtml('linea 1\nlinea 2')).toBe('linea 1 linea 2');
  });
});

describe('SP4_TokenConfidentiality - ST4_TokenLeakageTest', () => {
  test.each([
    'ghp_abcdefghijklmnopqrstuvwxyz123456',
    'ghs_abcdefghijklmnopqrstuvwxyz123456',
    'github_pat_abcdefghijklmnopqrstuvwxyz_123456',
  ])('enmascara el secreto %s', (secret) => {
    const redacted = redactSecrets(`Token: ${secret}`);

    expect(redacted).not.toContain(secret);
    expect(redacted).toContain('[REDACTED]');
  });

  test('sanea objetos anidados sin mutar el original', () => {
    const original = {
      message: 'fallo con ghp_abcdefghijklmnopqrstuvwxyz123456',
      nested: ['ghs_abcdefghijklmnopqrstuvwxyz123456'],
    };

    const redacted = redactSecrets(original);

    expect(redacted.message).not.toContain('ghp_');
    expect(redacted.nested[0]).not.toContain('ghs_');
    expect(original.message).toContain('ghp_');
  });
});

describe('SP5_BoundedProcessing - ST5_MassiveDiffTruncationTest', () => {
  test('trunca un comentario masivo por debajo de 65.536 caracteres', () => {
    const massive = `## Informe\n\n${'linea de diff\n'.repeat(10000)}`;
    const truncated = truncateSafely(massive, MAX_COMMENT_LENGTH);

    expect(massive.length).toBeGreaterThan(MAX_COMMENT_LENGTH);
    expect(truncated.length).toBeLessThanOrEqual(MAX_COMMENT_LENGTH);
    expect(truncated).toContain('Contenido truncado');
  });

  test('respeta límites pequeños sin superarlos', () => {
    const truncated = truncateSafely('x'.repeat(1000), 100);

    expect(truncated.length).toBeLessThanOrEqual(100);
    expect(truncated).toContain('Contenido truncado');
  });
});
