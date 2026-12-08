const {
  renderDeliveryComment,
  sanitizeMarkdownText,
} = require('../../src/reporter/delivery-comment');
const { REPORT_MARKER } = require('../../src/reporter/pr-notifier');

describe('HU02 - delivery-comment (Renderizado del comentario de entrega)', () => {
  const sampleResult = {
    status: 'warning',
    reasons: ['1 aportación desconocida requiere revisión'],
    thresholdAi: 50,
    exceedsThreshold: false,
    authorship: {
      totals: { human: 2, aiAssisted: 1, unknown: 1, total: 4 },
      percentages: { human: 50.0, aiAssisted: 25.0, unknown: 25.0 },
      lines: { human: 120, aiAssisted: 40, unknown: 10, total: 170 },
    },
    quality: {
      status: 'passed',
      reasons: [],
    },
    attention: [
      {
        sha: 'abc1234567',
        shortSha: 'abc1234',
        author: 'Pablo',
        origin: 'ai-assisted',
        rule: 'co-authored-by-ai',
        reason: 'Trailer | con `backticks` y\nsalto de línea',
        files: [
          { filename: 'src/a.js', ranges: [{ start: 10, end: 15 }] },
          { filename: 'src/b.js', ranges: [] },
        ],
      },
    ],
    truncated: false,
    delivery: {
      repository: 'Aoex2612/Proyecto-GPS',
      pullRequest: 42,
    },
  };

  test('sanitizeMarkdownText neutraliza saltos, pipes y backticks', () => {
    expect(sanitizeMarkdownText('linea1\nlinea2 | `code`')).toBe("linea1 linea2 \\| 'code'");
    expect(sanitizeMarkdownText('')).toBe('');
    expect(sanitizeMarkdownText(null)).toBe('');
  });

  test('incluye título, estado global, desglose, umbral, Quality Gate y REPORT_MARKER', () => {
    const md = renderDeliveryComment(sampleResult);

    expect(md).toContain(REPORT_MARKER);
    expect(md).toContain('Resumen de la Entrega');
    expect(md).toContain('WARNING');
    expect(md).toContain('Humana');
    expect(md).toContain('Asistida por IA');
    expect(md).toContain('Desconocida');
    expect(md).toContain('50%');
    expect(md).toContain('25%');
    expect(md).toContain('Quality Gate');
    expect(md).toContain('passed');
  });

  test('incluye sección Requiere supervisión con rangos archivo:Lx-Ly y escapa caracteres', () => {
    const md = renderDeliveryComment(sampleResult);

    expect(md).toContain('Requiere supervisión');
    expect(md).toContain('`src/a.js:L10-L15`');
    expect(md).toContain('`src/b.js`');
    expect(md).not.toContain('Trailer | con `backticks` y\nsalto');
    expect(md).toContain("Trailer \\| con 'backticks' y salto");
  });

  test('muestra "Sin secciones pendientes" cuando attention está vacío', () => {
    const cleanResult = {
      ...sampleResult,
      status: 'passed',
      reasons: [],
      attention: [],
    };
    const md = renderDeliveryComment(cleanResult);

    expect(md).toContain('Sin secciones pendientes');
  });

  test('explica por qué queda bloqueada cuando status es failed', () => {
    const failedResult = {
      ...sampleResult,
      status: 'failed',
      reasons: ['Quality Gate en ERROR', 'IA supera el umbral'],
      quality: { status: 'failed', reasons: ['Quality Gate en ERROR'] },
    };
    const md = renderDeliveryComment(failedResult);

    expect(md).toContain('FAILED');
    expect(md).toContain('Motivos del dictamen');
    expect(md).toContain('Entrega bloqueada');
    expect(md).toContain('Quality Gate en ERROR');
  });

  test('maneja entrega sin datos sin generar tablas vacías', () => {
    const emptyResult = {
      status: 'passed',
      reasons: [],
      thresholdAi: 50,
      authorship: {
        totals: { human: 0, aiAssisted: 0, unknown: 0, total: 0 },
        percentages: { human: 0, aiAssisted: 0, unknown: 0 },
        lines: { human: 0, aiAssisted: 0, unknown: 0, total: 0 },
      },
      quality: { status: 'skipped', reasons: [] },
      attention: [],
      delivery: {},
    };
    const md = renderDeliveryComment(emptyResult);

    expect(md).toContain(REPORT_MARKER);
    expect(md).toContain('Sin aportaciones detectadas');
    expect(md).not.toContain('| Origen |');
  });
});
