/**
 * Tests de HU02: consolidación del resultado de la entrega.
 *
 * Cubren los estados passed/warning/failed, el umbral de IA, la calidad
 * omitida, la sección de supervisión con y sin parches y el truncado.
 */

const {
  buildDeliveryResult,
  extractAddedRanges,
  MAX_ATTENTION_ENTRIES,
} = require('../../src/reporter/delivery-result');

/**
 * Construye un resultado de autoría con la forma de `detectAuthorship`.
 * @param {object} [overrides]
 * @returns {object}
 */
function createAuthorship(overrides = {}) {
  const base = {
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
      unknown: 0,
      total: 3,
      percentage: { human: 66.7, aiAssisted: 33.3, unknown: 0 },
      lines: { human: 100, aiAssisted: 50, unknown: 0, total: 150 },
    },
    verdict: { status: 'passed', exceedsThreshold: false, reasons: [] },
    thresholdAi: 50,
    contributions: [
      {
        sha: '1111111aaaaaaa',
        author: { name: 'Ana Humana' },
        origin: 'human',
        rule: 'no-ai-evidence',
        reason: 'Sin evidencias de IA',
        files: [{ filename: 'src/humano.js', patch: '@@ -1 +1,2 @@\n+uno\n+dos' }],
      },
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
    ],
  };

  return {
    ...base,
    ...overrides,
    authorship: { ...base.authorship, ...(overrides.authorship || {}) },
    verdict: { ...base.verdict, ...(overrides.verdict || {}) },
    delivery: { ...base.delivery, ...(overrides.delivery || {}) },
    contributions: overrides.contributions ?? base.contributions,
  };
}

const passedQuality = {
  status: 'passed',
  qualityGate: 'OK',
  metrics: { coverage: 90 },
  issues: [],
  thresholds: {},
  reasons: [],
};

describe('HU02 - buildDeliveryResult', () => {
  test('devuelve passed cuando la calidad pasa y la IA está dentro del umbral', () => {
    const result = buildDeliveryResult({
      authorship: createAuthorship(),
      quality: passedQuality,
      thresholdAi: 50,
      failOnThreshold: true,
    });

    expect(result.status).toBe('passed');
    expect(result.authorship.totals).toEqual({ human: 2, ai: 1, unknown: 0, total: 3 });
    expect(result.authorship.percentages).toEqual({ human: 66.7, ai: 33.3, unknown: 0 });
    expect(result.authorship.lines).toEqual({ human: 100, ai: 50, unknown: 0, total: 150 });
    expect(result.threshold).toEqual({
      value: 50,
      detected: 33.3,
      exceeded: false,
      enforced: true,
    });
    expect(result.reasons).toEqual([]);
  });

  test('devuelve warning cuando hay aportaciones desconocidas', () => {
    const authorship = createAuthorship({
      authorship: {
        human: 1,
        aiAssisted: 0,
        unknown: 1,
        total: 2,
        percentage: { human: 50, aiAssisted: 0, unknown: 50 },
      },
      verdict: {
        status: 'review_required',
        exceedsThreshold: false,
        reasons: ['Procedencia desconocida'],
      },
      contributions: [
        {
          sha: '3333333ccccccc',
          author: { name: 'Anónimo' },
          origin: 'unknown',
          rule: 'ambiguous-identity',
          reason: 'Identidad genérica',
          files: [{ filename: 'src/desconocido.js' }],
        },
      ],
    });

    const result = buildDeliveryResult({ authorship, quality: passedQuality });

    expect(result.status).toBe('warning');
    expect(result.attention).toHaveLength(1);
    expect(result.attention[0].origin).toBe('unknown');
    expect(result.attention[0].files[0]).toEqual({
      filename: 'src/desconocido.js',
      ranges: [],
    });
    expect(result.reasons.join(' ')).toMatch(/desconocid/i);
  });

  test('devuelve warning cuando el Quality Gate está en warning', () => {
    const result = buildDeliveryResult({
      authorship: createAuthorship(),
      quality: { ...passedQuality, status: 'warning', reasons: ['Cobertura justa'] },
    });

    expect(result.status).toBe('warning');
    expect(result.reasons).toContain('Cobertura justa');
  });

  test('devuelve failed cuando el Quality Gate falla', () => {
    const result = buildDeliveryResult({
      authorship: createAuthorship(),
      quality: { ...passedQuality, status: 'failed', reasons: ['Cobertura 10% < 80%'] },
    });

    expect(result.status).toBe('failed');
    expect(result.reasons).toContain('Cobertura 10% < 80%');
    expect(result.reasons.join(' ')).toMatch(/Quality Gate/i);
  });

  test('devuelve failed si se supera el umbral y el bloqueo está activo', () => {
    const authorship = createAuthorship({
      authorship: {
        human: 1,
        aiAssisted: 4,
        unknown: 0,
        total: 5,
        percentage: { human: 20, aiAssisted: 80, unknown: 0 },
      },
      verdict: { status: 'review_required', exceedsThreshold: true, reasons: [] },
    });

    const result = buildDeliveryResult({
      authorship,
      quality: passedQuality,
      thresholdAi: 50,
      failOnThreshold: true,
    });

    expect(result.status).toBe('failed');
    expect(result.threshold.exceeded).toBe(true);
    expect(result.reasons.join(' ')).toMatch(/bloqueada/i);
  });

  test('no falla por umbral si failOnThreshold está desactivado', () => {
    const authorship = createAuthorship({
      authorship: {
        human: 1,
        aiAssisted: 4,
        unknown: 0,
        total: 5,
        percentage: { human: 20, aiAssisted: 80, unknown: 0 },
      },
      verdict: { status: 'review_required', exceedsThreshold: true, reasons: [] },
    });

    const result = buildDeliveryResult({
      authorship,
      quality: passedQuality,
      thresholdAi: 50,
      failOnThreshold: false,
    });

    expect(result.status).toBe('passed');
    expect(result.threshold.enforced).toBe(false);
    expect(result.reasons.join(' ')).toMatch(/bloqueo.*desactivado/i);
  });

  test('quality skipped produce passed y conserva el motivo', () => {
    const result = buildDeliveryResult({
      authorship: createAuthorship(),
      quality: {
        status: 'skipped',
        qualityGate: 'NONE',
        reasons: ['SONAR_TOKEN no configurado'],
      },
    });

    expect(result.status).toBe('passed');
    expect(result.reasons).toContain('SONAR_TOKEN no configurado');
  });

  test('extrae rangos de líneas añadidas y deja ranges vacío sin parche', () => {
    const result = buildDeliveryResult({
      authorship: createAuthorship({
        contributions: [
          {
            sha: 'aaaaaaaaaaaa',
            author: { name: 'IA' },
            origin: 'ai-assisted',
            rule: 'ai-trailer',
            reason: 'Asistido',
            files: [
              {
                filename: 'src/uno.js',
                patch: '@@ -1,2 +1,3 @@\n contexto\n-eliminada\n+linea nueva\n+otra linea',
              },
              { filename: 'src/dos.js' },
            ],
          },
        ],
      }),
      quality: passedQuality,
    });

    expect(result.attention[0].shortSha).toBe('aaaaaaa');
    expect(result.attention[0].files).toEqual([
      { filename: 'src/uno.js', ranges: [{ start: 2, end: 3 }] },
      { filename: 'src/dos.js', ranges: [] },
    ]);
  });

  test('trunca la sección de supervisión a 20 entradas', () => {
    const contributions = Array.from({ length: MAX_ATTENTION_ENTRIES + 5 }, (_, index) => ({
      sha: `sha-${index}`,
      author: { name: `Autor ${index}` },
      origin: 'ai_assisted',
      rule: 'ai-trailer',
      reason: 'Asistido',
      files: [{ filename: `src/file-${index}.js` }],
    }));

    const result = buildDeliveryResult({
      authorship: createAuthorship({ contributions }),
      quality: passedQuality,
    });

    expect(result.attention).toHaveLength(MAX_ATTENTION_ENTRIES);
    expect(result.attentionTruncated).toBe(true);
    expect(result.attention.truncated).toBe(true);
  });

  test('extractAddedRanges agrupa líneas contiguas y separa hunks', () => {
    const ranges = extractAddedRanges(
      ['@@ -1 +1,2 @@', '+a', '+b', '@@ -10,1 +20,2 @@', ' contexto', '+c'].join('\n'),
    );

    expect(ranges).toEqual([
      { start: 1, end: 2 },
      { start: 21, end: 21 },
    ]);
  });

  test('tolera entradas vacías sin lanzar excepciones', () => {
    const result = buildDeliveryResult({});

    expect(result.status).toBe('passed');
    expect(result.authorship.totals.total).toBe(0);
    expect(result.attention).toHaveLength(0);
    expect(result.attentionTruncated).toBe(false);
    expect(result.quality.status).toBe('skipped');
  });
});
