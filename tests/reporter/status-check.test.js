/**
 * Tests de HU02: Status Check de GitHub.
 *
 * Comprueban el mapeo de estados, el límite de 140 caracteres, el contexto por
 * defecto y que un fallo de la API no interrumpe la Action.
 */

jest.mock('@actions/core', () => ({
  info: jest.fn(),
  warning: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
}));

const core = require('@actions/core');
const {
  DEFAULT_CONTEXT,
  MAX_DESCRIPTION_LENGTH,
  publishStatusCheck,
  resolveStatusCheck,
} = require('../../src/reporter/status-check');

/**
 * Crea un cliente Octokit mínimo.
 * @returns {object}
 */
function createClient() {
  return {
    rest: {
      repos: {
        createCommitStatus: jest.fn().mockResolvedValue({ data: { id: 99 } }),
      },
    },
  };
}

describe('HU02 - Status Check', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test.each([
    ['passed', 'success'],
    ['warning', 'success'],
    ['failed', 'failure'],
    ['pending', 'pending'],
  ])('mapea el estado %s a %s', (status, expected) => {
    expect(resolveStatusCheck({ status }).state).toBe(expected);
  });

  test('aplica fail-closed cuando el estado falta o no se reconoce', () => {
    expect(resolveStatusCheck({}).state).toBe('failure');
    expect(resolveStatusCheck({ status: 'desconocido' }).state).toBe('failure');
    expect(resolveStatusCheck(null).state).toBe('failure');
  });

  test('genera una descripción de una línea y como máximo 140 caracteres', () => {
    const { description } = resolveStatusCheck({
      status: 'failed',
      reasons: [`Motivo\nmuy largo ${'x'.repeat(300)}`],
    });

    expect(description.length).toBeLessThanOrEqual(MAX_DESCRIPTION_LENGTH);
    expect(description).not.toContain('\n');
  });

  test('publica el Status Check sobre el sha con el contexto por defecto', async () => {
    const client = createClient();
    const result = { status: 'passed', reasons: [] };

    const published = await publishStatusCheck(client, {
      owner: 'Aoex2612',
      repo: 'Proyecto-GPS',
      sha: 'abcdef123456',
      result,
    });

    expect(client.rest.repos.createCommitStatus).toHaveBeenCalledWith({
      owner: 'Aoex2612',
      repo: 'Proyecto-GPS',
      sha: 'abcdef123456',
      state: 'success',
      description: expect.any(String),
      context: DEFAULT_CONTEXT,
    });
    expect(published).toEqual(
      expect.objectContaining({
        published: true,
        state: 'success',
        context: DEFAULT_CONTEXT,
        id: 99,
      }),
    );
  });

  test('permite personalizar el contexto', async () => {
    const client = createClient();

    await publishStatusCheck(client, {
      owner: 'Aoex2612',
      repo: 'Proyecto-GPS',
      sha: 'abcdef123456',
      result: { status: 'failed', reasons: [] },
      context: 'Custom Gate',
    });

    expect(client.rest.repos.createCommitStatus).toHaveBeenCalledWith(
      expect.objectContaining({
        state: 'failure',
        context: 'Custom Gate',
      }),
    );
  });

  test('no lanza excepción ni expone secretos si la API falla', async () => {
    const client = createClient();
    client.rest.repos.createCommitStatus.mockRejectedValue(
      new Error('API error con token ghp_abcdefghijklmnopqrstuvwxyz123456'),
    );

    const published = await publishStatusCheck(client, {
      owner: 'Aoex2612',
      repo: 'Proyecto-GPS',
      sha: 'abcdef123456',
      result: { status: 'passed', reasons: [] },
    });

    expect(published.published).toBe(false);
    expect(core.warning).toHaveBeenCalledWith(
      expect.stringContaining('No se pudo publicar el Status Check'),
    );
    expect(core.warning.mock.calls[0][0]).not.toContain('ghp_abcdefghijklmnopqrstuvwxyz123456');
  });

  test('no lanza excepción si faltan datos obligatorios', async () => {
    const client = createClient();

    const published = await publishStatusCheck(client, {
      owner: 'Aoex2612',
      repo: 'Proyecto-GPS',
      result: { status: 'passed' },
    });

    expect(published.published).toBe(false);
    expect(client.rest.repos.createCommitStatus).not.toHaveBeenCalled();
    expect(core.warning).toHaveBeenCalled();
  });
});
