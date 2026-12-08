jest.mock('@actions/core', () => ({
  warning: jest.fn(),
  info: jest.fn(),
}));

const core = require('@actions/core');
const {
  DEFAULT_STATUS_CONTEXT,
  resolveStatusCheck,
  publishStatusCheck,
} = require('../../src/reporter/status-check');

describe('HU02 - status-check (Publicación de Status Check en GitHub)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('resolveStatusCheck', () => {
    test('mapea passed a success con descripción <= 140 caracteres y sin saltos', () => {
      const check = resolveStatusCheck({
        status: 'passed',
        authorship: { percentages: { human: 80, aiAssisted: 20 } },
        quality: { status: 'passed' },
      });

      expect(check.state).toBe('success');
      expect(check.description.length).toBeLessThanOrEqual(140);
      expect(check.description).not.toMatch(/[\r\n]/);
    });

    test('mapea warning a pending', () => {
      const check = resolveStatusCheck({
        status: 'warning',
        reasons: ['1 aportación desconocida\ncon salto de línea'],
      });

      expect(check.state).toBe('pending');
      expect(check.description).not.toMatch(/[\r\n]/);
      expect(check.description.length).toBeLessThanOrEqual(140);
    });

    test('mapea failed a failure y recorta descripciones muy largas a 140 caracteres', () => {
      const longReason = 'Motivo muy largo '.repeat(20);
      const check = resolveStatusCheck({
        status: 'failed',
        reasons: [longReason],
      });

      expect(check.state).toBe('failure');
      expect(check.description.length).toBeLessThanOrEqual(140);
    });
  });

  describe('publishStatusCheck', () => {
    test('llama a client.rest.repos.createCommitStatus con sha y contexto por defecto', async () => {
      const createCommitStatus = jest.fn().mockResolvedValue({ data: { id: 1 } });
      const client = { rest: { repos: { createCommitStatus } } };

      const res = await publishStatusCheck(client, {
        owner: 'Aoex2612',
        repo: 'Proyecto-GPS',
        sha: 'abc1234',
        result: { status: 'passed', authorship: { percentages: { human: 100, aiAssisted: 0 } } },
      });

      expect(res.published).toBe(true);
      expect(createCommitStatus).toHaveBeenCalledWith(
        expect.objectContaining({
          owner: 'Aoex2612',
          repo: 'Proyecto-GPS',
          sha: 'abc1234',
          state: 'success',
          context: DEFAULT_STATUS_CONTEXT,
        }),
      );
    });

    test('no falla el job si createCommitStatus lanza un error; registra warning y continúa', async () => {
      const createCommitStatus = jest.fn().mockRejectedValue(new Error('API rate limit'));
      const client = { rest: { repos: { createCommitStatus } } };

      const res = await publishStatusCheck(client, {
        owner: 'Aoex2612',
        repo: 'Proyecto-GPS',
        sha: 'abc1234',
        result: { status: 'passed' },
      });

      expect(res.published).toBe(false);
      expect(core.warning).toHaveBeenCalledWith(
        expect.stringContaining('No se pudo publicar el Status Check'),
      );
    });
  });
});
