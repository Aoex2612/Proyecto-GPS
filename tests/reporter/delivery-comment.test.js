/**
 * Tests de HU02: render del comentario de entrega.
 *
 * Verifican los cuatro criterios visibles en la PR, el escapado de contenido
 * no fiable y el truncado seguro del comentario.
 */

const { buildDeliveryResult } = require('../../src/reporter/delivery-result');
const { renderDeliveryComment } = require('../../src/reporter/delivery-comment');
const { REPORT_MARKER } = require('../../src/reporter/pr-notifier');
const { MAX_COMMENT_LENGTH } = require('../../src/security/delivery-guard');

/**
 * Construye un resultado consolidado de ejemplo.
 * @param {object} [overrides]
 * @returns {object}
 */
function createResult(overrides = {}) {
  const authorship = {
    delivery: {
      repository: 'Aoex2612/Proyecto-GPS',
      pullRequest: 42,
      baseBranch: 'develop',
      headBranch: 'HU02-resumen-entrega',
      commitSha: 'abcdef1234567890',
    },
    authorship: {
      human: 2,
      aiAssisted: 1,
      unknown: 1,
      total: 4,
      percentage: { human: 50, aiAssisted: 25, unknown: 25 },
      lines: { human: 100, aiAssisted: 50, unknown: 25, total: 175 },
    },
    verdict: {
      status: 'review_required',
      exceedsThreshold: false,
      reasons: ['Se han detectado 1 aportación(es) con procedencia desconocida (UNKNOWN).'],
    },
    thresholdAi: 50,
    contributions: [
      {
        sha: '2222222bbbbbbb',
        author: { name: 'Copilot' },
        origin: 'ai_assisted',
        rule: 'ai-trailer',
        reason: 'Trailer explícito de IA',
        files: [
          {
            filename: 'src/asistido.js',
            patch: '@@ -1,2 +1,3 @@\n contexto\n-eliminada\n+linea nueva\n+otra linea',
          },
        ],
      },
      {
        sha: '3333333ccccccc',
        author: { name: 'Anónimo' },
        origin: 'unknown',
        rule: 'ambiguous-identity',
        reason: 'Identidad genérica',
        files: [{ filename: 'src/desconocido.js' }],
      },
    ],
  };

  return buildDeliveryResult({
    authorship,
    quality: {
      status: 'passed',
      qualityGate: 'OK',
      metrics: { coverage: 90 },
      issues: [],
      thresholds: {},
      reasons: [],
    },
    thresholdAi: 50,
    failOnThreshold: true,
    ...overrides,
  });
}

describe('HU02 - renderDeliveryComment', () => {
  test('incluye estado, desglose, umbral, quality gate, supervisión y motivos', () => {
    const markdown = renderDeliveryComment(createResult());

    expect(markdown).toContain('## 🧾 Resultado del análisis de la entrega');
    expect(markdown).toContain('🟡 Advertencia');
    expect(markdown).toContain('| Origen | Commits | % Commits | Líneas | % Líneas |');
    expect(markdown).toContain('| Humano | 2 | 50.0% | 100 | 57.1% |');
    expect(markdown).toContain('| Asistido por IA | 1 | 25.0% | 50 | 28.6% |');
    expect(markdown).toContain('| Desconocido | 1 | 25.0% | 25 | 14.3% |');
    expect(markdown).toContain('Umbral configurado');
    expect(markdown).toContain('25.0%');
    expect(markdown).toContain('Quality Gate');
    expect(markdown).toContain('Requiere supervisión');
    expect(markdown).toContain('src/asistido.js:L2-L3');
    expect(markdown).toContain('src/desconocido.js');
    expect(markdown).toContain('Motivos del dictamen');
    expect(markdown).toContain(REPORT_MARKER);
  });

  test('muestra el estado bloqueado y explica el motivo', () => {
    const result = createResult();
    result.status = 'failed';
    result.reasons = ['La entrega queda bloqueada: el porcentaje de IA supera el umbral.'];

    const markdown = renderDeliveryComment(result);

    expect(markdown).toContain('🔴 Bloqueado');
    expect(markdown).toContain('La entrega queda **bloqueada**');
    expect(markdown).toContain('supera el umbral');
  });

  test('muestra un mensaje explícito y no genera tablas vacías sin datos', () => {
    const markdown = renderDeliveryComment(
      buildDeliveryResult({ authorship: null, quality: { status: 'skipped', reasons: [] } }),
    );

    expect(markdown).toContain('No hay datos suficientes');
    expect(markdown).not.toContain('| Origen | Commits');
    expect(markdown).toContain(REPORT_MARKER);
  });

  test('escapa Markdown/HTML y enmascara secretos de mensajes no fiables', () => {
    const result = createResult();
    result.reasons = [
      'Motivo con | tubería `backtick` <script>alert(1)</script> [enlace](javascript:alert(1))',
      'Token filtrado: ghp_abcdefghijklmnopqrstuvwxyz123456',
    ];
    result.quality.reasons = ['Quality | con `código` y <img src=x onerror=alert(1)>'];
    result.attention[0].author = 'Autor | <b>malicioso</b>';
    result.attention[0].reason = 'Razón | con `backtick` y <script>alert(2)</script>';
    result.attention[0].files[0].filename = 'src/archivo|peligroso.js';

    const markdown = renderDeliveryComment(result);

    expect(markdown).not.toContain('<script>');
    expect(markdown).not.toContain('<img');
    expect(markdown).not.toContain('](javascript:');
    expect(markdown).not.toContain('ghp_abcdefghijklmnopqrstuvwxyz123456');
    expect(markdown).toContain('&lt;script&gt;');
    expect(markdown).toContain('REDACTED');
    expect(markdown).toContain('\\|');
  });

  test('trunca el comentario a 65.536 caracteres manteniendo el marcador', () => {
    const result = createResult();
    result.reasons = Array.from(
      { length: 3000 },
      (_, index) => `Motivo ${index}: ${'x'.repeat(120)}`,
    );

    const markdown = renderDeliveryComment(result);

    expect(markdown.length).toBeLessThanOrEqual(MAX_COMMENT_LENGTH);
    expect(markdown).toContain('Contenido truncado');
    expect(markdown).toContain(REPORT_MARKER);
    expect(markdown.endsWith(REPORT_MARKER)).toBe(true);
  });
});
