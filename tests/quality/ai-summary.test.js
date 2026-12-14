/**
 * Pruebas del resumen de calidad con IA (P11 - Actividad 3/4).
 * El cliente `openai` se inyecta simulado: no se realiza ninguna llamada real.
 */

const { evaluateQuality } = require('../../src/quality/quality-evaluator');
const {
  MAX_WORDS,
  assertValidReport,
  buildMessages,
  buildUserContext,
  countWords,
  createOpenAIClient,
  summarizeQualityReport,
} = require('../../src/quality/ai-summary');

const PROMPT_BASIC = 'Eres un asistente que resume informes de calidad de software.';

function sampleReport(overrides = {}) {
  return evaluateQuality({
    qualityGate: 'ERROR',
    metrics: { coverage: 45, duplication: 7, bugs: 3, vulnerabilities: 1, securityHotspots: 2 },
    thresholds: { minCoverage: 80, maxDuplication: 3 },
    ...overrides,
  });
}

function mockClient(content, { finishReason = 'stop' } = {}) {
  const create = jest.fn(async () => ({
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: finishReason }],
  }));
  return { client: { chat: { completions: { create } } }, create };
}

describe('construcción del prompt y del contexto', () => {
  test('el prompt mejorado define rol, formato y prohibiciones', () => {
    const messages = buildMessages(sampleReport(), 'improved');
    expect(messages[0].role).toBe('system');
    expect(messages[0].content).toMatch(/80 palabras/);
    expect(messages[0].content).toMatch(/texto plano/);
    expect(messages[0].content).toMatch(/no inventes/i);
  });

  test('el prompt inicial es más permisivo que el mejorado', () => {
    const basic = buildMessages(sampleReport(), 'basic')[0].content;
    const improved = buildMessages(sampleReport(), 'improved')[0].content;
    expect(basic).not.toBe(improved);
    expect(basic).not.toMatch(/80 palabras/);
  });

  test('el contexto incluye solo métricas agregadas y marca las ausentes', () => {
    const context = buildUserContext(sampleReport());
    expect(context).toMatch(/coverage/);
    expect(context).toMatch(/complexity.*no disponible/);
    expect(context).toMatch(/motivos:/);
  });

  test('el contexto incluye el umbral de complejidad cuando existe', () => {
    const context = buildUserContext(
      sampleReport({ metrics: { coverage: 90 }, thresholds: { maxComplexity: 20 } }),
    );
    expect(context).toMatch(/complejidad máxima 20/);
  });

  test('no se filtran issues, rutas ni mensajes del informe', () => {
    const report = sampleReport({
      issues: [{ key: 'x', message: 'secreto', component: 'src/app.js', line: 10 }],
    });
    const context = buildUserContext(report);
    expect(context).not.toMatch(/secreto/);
    expect(context).not.toMatch(/src\/app\.js/);
  });
});

describe('validación de entrada', () => {
  test('un informe omitido se rechaza sin llamar al cliente', async () => {
    const { client, create } = mockClient('texto');
    await expect(
      summarizeQualityReport({ status: 'skipped', qualityGate: 'NONE', metrics: {} }, { client }),
    ).rejects.toThrow(/omitido/);
    expect(create).not.toHaveBeenCalled();
  });

  test('un informe sin métricas se rechaza', async () => {
    const { client } = mockClient('texto');
    await expect(
      summarizeQualityReport({ status: 'failed', qualityGate: 'ERROR', metrics: {} }, { client }),
    ).rejects.toThrow(/métricas/);
  });

  test('assertValidReport rechaza valores nulos', () => {
    expect(() => assertValidReport(null)).toThrow(/no válido/);
  });

  test('assertValidReport exige status y qualityGate', () => {
    expect(() => assertValidReport({ status: 'passed' })).toThrow(/status y qualityGate/);
  });

  test('una versión de prompt desconocida se rechaza', async () => {
    expect(() => buildMessages(sampleReport(), 'desconocido')).toThrow(/desconocida/);
    await expect(
      summarizeQualityReport(sampleReport(), { promptVersion: 'desconocido', client: {} }),
    ).rejects.toThrow(/desconocida/);
  });
});

describe('llamada y extracción de la respuesta', () => {
  test('una respuesta válida se devuelve como resumen', async () => {
    const { client, create } = mockClient('La cobertura no alcanza el mínimo requerido.');
    const result = await summarizeQualityReport(sampleReport(), { client, model: 'test-model' });

    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0].model).toBe('test-model');
    expect(create.mock.calls[0][0].stream).toBe(false);
    expect(result.summary).toBe('La cobertura no alcanza el mínimo requerido.');
    expect(result.wordCount).toBe(7);
    expect(result.withinWordLimit).toBe(true);
    expect(result.promptVersion).toBe('improved');
  });

  test('el prompt básico se envía cuando se solicita', async () => {
    const { client, create } = mockClient('resumen');
    await summarizeQualityReport(sampleReport(), { client, promptVersion: 'basic' });
    expect(create.mock.calls[0][0].messages[0].content).toBe(PROMPT_BASIC);
  });

  test('una respuesta vacía lanza un error controlado', async () => {
    const { client } = mockClient('   ');
    await expect(summarizeQualityReport(sampleReport(), { client })).rejects.toThrow(/vacía/);
  });

  test('una respuesta con estructura inesperada no rompe la aplicación', async () => {
    const client = { chat: { completions: { create: jest.fn(async () => ({})) } } };
    await expect(summarizeQualityReport(sampleReport(), { client })).rejects.toThrow(
      /estructura inesperada/,
    );
  });

  test('un resumen que supera el límite se marca con aviso', async () => {
    const longText = Array.from({ length: MAX_WORDS + 5 }, () => 'palabra').join(' ');
    const { client } = mockClient(longText);
    const result = await summarizeQualityReport(sampleReport(), { client });
    expect(result.wordCount).toBe(MAX_WORDS + 5);
    expect(result.withinWordLimit).toBe(false);
    expect(result.warning).toMatch(/supera/);
  });

  test('el error de la API se propaga sin exponer la clave', async () => {
    const apiKey = 'clave-secreta-123';
    const client = {
      chat: {
        completions: {
          create: jest.fn(async () => {
            throw new Error(`401 Incorrect API key provided: ${apiKey}`);
          }),
        },
      },
    };
    const promise = summarizeQualityReport(sampleReport(), { client, apiKey });
    await expect(promise).rejects.toThrow(/401/);
    await expect(promise).rejects.not.toThrow(apiKey);
  });
});

test('countWords ignora espacios repetidos', () => {
  expect(countWords('  uno   dos \n tres ')).toBe(3);
});

test('createOpenAIClient construye el cliente del SDK', () => {
  const client = createOpenAIClient({
    apiKey: 'test-key',
    baseURL: 'https://example.test/v1',
    timeout: 1000,
    maxRetries: 0,
  });
  expect(client.chat.completions).toBeDefined();
});
