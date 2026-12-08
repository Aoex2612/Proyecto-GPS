const {
  buildDeliveryResult,
  extractAddedRangesFromPatch,
} = require('../../src/reporter/delivery-result');

describe('HU02 - delivery-result (Consolidador de resultado de entrega)', () => {
  const baseDelivery = {
    repository: 'Aoex2612/Proyecto-GPS',
    pullRequest: 42,
    baseBranch: 'develop',
    headBranch: 'feat/hu02',
    commitSha: 'abcdef1234567890',
  };

  function makeAuthorship({
    human = 2,
    aiAssisted = 0,
    unknown = 0,
    humanLines = 100,
    aiLines = 0,
    unknownLines = 0,
    exceedsThreshold = false,
    thresholdAi = 50,
    reasons = [],
    contributions = [],
  } = {}) {
    const total = human + aiAssisted + unknown;
    const totalLines = humanLines + aiLines + unknownLines;
    return {
      delivery: baseDelivery,
      authorship: {
        human,
        aiAssisted,
        unknown,
        total,
        percentage: {
          human: total > 0 ? Number(((human / total) * 100).toFixed(1)) : 0,
          aiAssisted: total > 0 ? Number(((aiAssisted / total) * 100).toFixed(1)) : 0,
          unknown: total > 0 ? Number(((unknown / total) * 100).toFixed(1)) : 0,
        },
        lines: {
          human: humanLines,
          aiAssisted: aiLines,
          unknown: unknownLines,
          total: totalLines,
        },
      },
      verdict: {
        status: exceedsThreshold || unknown > 0 ? 'review_required' : 'passed',
        exceedsThreshold,
        reasons,
      },
      thresholdAi,
      contributions,
    };
  }

  describe('extractAddedRangesFromPatch', () => {
    test('extrae rangos de líneas añadidas desde un patch unified diff', () => {
      const patch = [
        '@@ -10,4 +10,6 @@ function test() {',
        ' const a = 1;',
        '+const b = 2;',
        '+const c = 3;',
        ' return a;',
        '@@ -40,0 +42,3 @@',
        '+// nuevo bloque',
        '+const d = 4;',
        '+const e = 5;',
      ].join('\n');

      const ranges = extractAddedRangesFromPatch(patch);
      expect(ranges).toEqual([
        { start: 11, end: 12 },
        { start: 42, end: 44 },
      ]);
    });

    test('devuelve array vacío si no hay patch o no contiene líneas añadidas', () => {
      expect(extractAddedRangesFromPatch('')).toEqual([]);
      expect(extractAddedRangesFromPatch(null)).toEqual([]);
      expect(extractAddedRangesFromPatch('@@ -1,2 +1,1 @@\n-const x = 1;')).toEqual([]);
    });
  });

  describe('buildDeliveryResult - cálculo de estado único', () => {
    test('devuelve passed cuando autoría y calidad pasan', () => {
      const result = buildDeliveryResult({
        authorship: makeAuthorship(),
        quality: { status: 'passed', reasons: [] },
        thresholdAi: 50,
        failOnThreshold: true,
      });

      expect(result.status).toBe('passed');
      expect(result.authorship.totals).toEqual({
        human: 2,
        aiAssisted: 0,
        unknown: 0,
        total: 2,
      });
      expect(result.attention).toEqual([]);
      expect(result.truncated).toBe(false);
    });

    test('devuelve passed cuando quality.status es skipped', () => {
      const result = buildDeliveryResult({
        authorship: makeAuthorship(),
        quality: { status: 'skipped', reasons: ['SonarCloud deshabilitado'] },
        thresholdAi: 50,
        failOnThreshold: true,
      });

      expect(result.status).toBe('passed');
      expect(result.reasons).toContain('SonarCloud deshabilitado');
    });

    test('devuelve warning cuando hay aportaciones unknown', () => {
      const result = buildDeliveryResult({
        authorship: makeAuthorship({
          human: 2,
          unknown: 1,
          unknownLines: 15,
          reasons: ['1 aportación desconocida'],
        }),
        quality: { status: 'passed', reasons: [] },
      });

      expect(result.status).toBe('warning');
      expect(result.reasons).toContain('1 aportación desconocida');
    });

    test('devuelve warning cuando quality.status es warning', () => {
      const result = buildDeliveryResult({
        authorship: makeAuthorship(),
        quality: { status: 'warning', reasons: ['Cobertura cercana al mínimo'] },
      });

      expect(result.status).toBe('warning');
      expect(result.reasons).toContain('Cobertura cercana al mínimo');
    });

    test('devuelve failed cuando quality.status es failed', () => {
      const result = buildDeliveryResult({
        authorship: makeAuthorship(),
        quality: { status: 'failed', reasons: ['Quality Gate en ERROR'] },
      });

      expect(result.status).toBe('failed');
      expect(result.reasons).toContain('Quality Gate en ERROR');
    });

    test('devuelve failed cuando se supera el umbral de IA y failOnThreshold es true', () => {
      const result = buildDeliveryResult({
        authorship: makeAuthorship({
          human: 1,
          aiAssisted: 3,
          exceedsThreshold: true,
          reasons: ['IA (75%) supera el umbral (50%)'],
        }),
        quality: { status: 'passed', reasons: [] },
        thresholdAi: 50,
        failOnThreshold: true,
      });

      expect(result.status).toBe('failed');
      expect(result.reasons).toContain('IA (75%) supera el umbral (50%)');
    });

    test('devuelve warning si se supera el umbral de IA pero failOnThreshold es false', () => {
      const result = buildDeliveryResult({
        authorship: makeAuthorship({
          human: 1,
          aiAssisted: 3,
          exceedsThreshold: true,
          reasons: ['IA (75%) supera el umbral (50%)'],
        }),
        quality: { status: 'passed', reasons: [] },
        thresholdAi: 50,
        failOnThreshold: false,
      });

      expect(result.status).toBe('warning');
    });
  });

  describe('attention[] y truncado', () => {
    test('construye attention[] para contribuciones no humanas con y sin patch', () => {
      const contributions = [
        {
          sha: '1111111aaaa',
          author: { name: 'Pablo' },
          origin: 'human',
          rule: 'no-ai-evidence',
          reason: 'Humano',
          files: [{ filename: 'src/a.js', patch: '@@ -1,0 +1,2 @@\n+a\n+b' }],
        },
        {
          sha: '2222222bbbb',
          author: { name: 'Copilot' },
          origin: 'ai-assisted',
          rule: 'co-authored-by-ai',
          reason: 'Trailer IA',
          files: [
            { filename: 'src/b.js', patch: '@@ -5,1 +5,2 @@\n x\n+y' },
            { filename: 'src/c.js' },
          ],
        },
      ];

      const result = buildDeliveryResult({
        authorship: makeAuthorship({ human: 1, aiAssisted: 1, contributions }),
        quality: { status: 'passed', reasons: [] },
      });

      expect(result.attention).toHaveLength(1);
      expect(result.attention[0]).toEqual({
        sha: '2222222bbbb',
        shortSha: '2222222',
        author: 'Copilot',
        origin: 'ai-assisted',
        rule: 'co-authored-by-ai',
        reason: 'Trailer IA',
        files: [
          { filename: 'src/b.js', ranges: [{ start: 6, end: 6 }] },
          { filename: 'src/c.js', ranges: [] },
        ],
      });
    });

    test('limita attention[] a 20 entradas y marca truncated: true si hay más', () => {
      const contributions = Array.from({ length: 25 }, (_, i) => ({
        sha: `sha${String(i).padStart(7, '0')}`,
        author: { name: `Dev ${i}` },
        origin: 'ai-assisted',
        rule: 'co-authored-by-ai',
        reason: 'IA',
        files: [],
      }));

      const result = buildDeliveryResult({
        authorship: makeAuthorship({ human: 0, aiAssisted: 25, contributions }),
        quality: { status: 'passed', reasons: [] },
      });

      expect(result.attention).toHaveLength(20);
      expect(result.truncated).toBe(true);
    });
  });
});
