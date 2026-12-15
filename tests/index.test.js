jest.mock('@actions/core', () => ({
  info: jest.fn(),
  warning: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
  getInput: jest.fn(),
  setOutput: jest.fn(),
  setFailed: jest.fn(),
  setSecret: jest.fn(),
}));

jest.mock('@actions/github', () => ({
  context: {
    repo: { owner: 'Aoex2612', repo: 'Proyecto-GPS' },
    sha: 'abc1234',
    payload: {
      number: 99,
      pull_request: {
        number: 99,
        base: { ref: 'develop' },
        head: { ref: 'feat/e2e', sha: 'abc1234' },
      },
    },
  },
  getOctokit: jest.fn(),
}));

jest.mock('../src/persistence', () => ({
  saveClassification: jest.fn().mockResolvedValue({ filePath: 'metrics.json' }),
}));

jest.mock('../src/quality', () => ({
  analyzeQuality: jest.fn(),
}));

jest.mock('../src/quality/ai-summary', () => ({
  summarizeQualityReport: jest.fn(),
}));

jest.mock('../src/reporter', () => {
  const actual = jest.requireActual('../src/reporter');
  return {
    ...actual,
    publishContinuously: jest.fn(),
  };
});

const core = require('@actions/core');
const github = require('@actions/github');
const { saveClassification } = require('../src/persistence');
const { analyzeQuality } = require('../src/quality');
const { summarizeQualityReport } = require('../src/quality/ai-summary');
const { REPORT_MARKER, publishContinuously } = require('../src/reporter');
const { appendQualitySection, resolveDelivery, resolveReviewStatus, run } = require('../src/index');

function mockInputs(overrides = {}) {
  const inputs = {
    'github-token': 'ghp_test_token',
    'threshold-ai': '50',
    'fail-on-threshold': 'true',
    'sonar-enabled': 'false',
    'fail-on-quality-gate': 'true',
    'metrics-path': 'metrics.json',
    ...overrides,
  };
  core.getInput.mockImplementation((name) => inputs[name] || '');
}

function createFakeOctokit(commits) {
  return {
    rest: {
      pulls: {
        listCommits: jest.fn().mockResolvedValue({ data: commits }),
      },
      repos: {
        listCommits: jest.fn().mockResolvedValue({ data: [] }),
      },
    },
  };
}

describe('Integración completa de la GitHub Action (src/index.js)', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...originalEnv };
    delete process.env.AI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    mockInputs();
    analyzeQuality.mockResolvedValue({
      source: 'sonarqube',
      status: 'skipped',
      reasons: ['deshabilitado'],
    });
    publishContinuously.mockResolvedValue({
      total: 1,
      published: 1,
      failed: 0,
      retries: 0,
      delays: [],
      results: [{ index: 0, status: 'published', attempts: 1 }],
    });
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  test('ejecuta autoría, persiste metrics.json, publica en PR y pasa con commits humanos', async () => {
    const octokit = createFakeOctokit([
      {
        sha: 'sha-human-1',
        commit: {
          message: 'feat: logica de negocio',
          author: { name: 'Ana', email: 'ana@uma.es', date: '2026-12-14T10:00:00Z' },
          committer: { name: 'Ana', email: 'ana@uma.es', date: '2026-12-14T10:00:00Z' },
        },
        author: { name: 'Ana', email: 'ana@uma.es', login: 'ana', type: 'User' },
        committer: { name: 'Ana', email: 'ana@uma.es', login: 'ana', type: 'User' },
      },
    ]);
    github.getOctokit.mockReturnValue(octokit);

    await run();

    expect(saveClassification).toHaveBeenCalledWith(
      expect.objectContaining({
        authorship: expect.objectContaining({ human: 1, aiAssisted: 0, total: 1 }),
      }),
      { filePath: 'metrics.json' },
    );
    expect(publishContinuously).toHaveBeenCalledWith(
      octokit,
      [
        expect.objectContaining({
          owner: 'Aoex2612',
          repo: 'Proyecto-GPS',
          pullNumber: 99,
          body: expect.stringContaining(REPORT_MARKER),
        }),
      ],
    );
    expect(core.setOutput).toHaveBeenCalledWith('review-status', 'passed');
    expect(core.setFailed).not.toHaveBeenCalled();
  });

  test('incluye sección de SonarCloud y resumen IA en el comentario cuando están activos', async () => {
    mockInputs({
      'sonar-enabled': 'true',
      'sonar-token': 'sonar-secret',
      'ai-api-key': 'gemini-secret',
    });
    github.getOctokit.mockReturnValue(
      createFakeOctokit([
        {
          sha: 'sha-human-2',
          commit: {
            message: 'chore: test',
            author: { name: 'Ana', email: 'ana@uma.es', date: '2026-12-14T10:00:00Z' },
            committer: { name: 'Ana', email: 'ana@uma.es', date: '2026-12-14T10:00:00Z' },
          },
          author: { name: 'Ana', email: 'ana@uma.es', login: 'ana', type: 'User' },
          committer: { name: 'Ana', email: 'ana@uma.es', login: 'ana', type: 'User' },
        },
      ]),
    );
    analyzeQuality.mockResolvedValue({
      source: 'sonarqube',
      status: 'passed',
      qualityGate: 'OK',
      metrics: { coverage: 95, duplication: 0.5, complexity: 120, bugs: 0, vulnerabilities: 0 },
      reasons: [],
    });
    summarizeQualityReport.mockResolvedValue({
      summary: 'El Quality Gate ha pasado con cobertura del 95% y cero bugs.',
    });

    await run();

    expect(core.setSecret).toHaveBeenCalledWith('gemini-secret');
    expect(summarizeQualityReport).toHaveBeenCalled();
    const publishedReport = publishContinuously.mock.calls[0][1][0];
    expect(publishedReport.body).toContain('Control de Calidad (SonarCloud)');
    expect(publishedReport.body).toContain('El Quality Gate ha pasado con cobertura del 95%');
    expect(core.setOutput).toHaveBeenCalledWith('review-status', 'passed');
  });

  test('falla la Action si se supera el umbral de IA y fail-on-threshold es true', async () => {
    mockInputs({ 'threshold-ai': '20', 'fail-on-threshold': 'true' });
    github.getOctokit.mockReturnValue(
      createFakeOctokit([
        {
          sha: 'sha-ai-1',
          commit: {
            message: 'feat: generado\n\nCo-authored-by: GitHub Copilot <copilot@github.com>',
            author: { name: 'Ana', email: 'ana@uma.es', date: '2026-12-14T10:00:00Z' },
            committer: { name: 'Ana', email: 'ana@uma.es', date: '2026-12-14T10:00:00Z' },
          },
          author: { name: 'Ana', email: 'ana@uma.es', login: 'ana', type: 'User' },
          committer: { name: 'Ana', email: 'ana@uma.es', login: 'ana', type: 'User' },
        },
      ]),
    );

    await run();

    expect(core.setOutput).toHaveBeenCalledWith('review-status', 'failed');
    expect(core.setFailed).toHaveBeenCalledWith(expect.stringContaining('supera el umbral (20%)'));
  });

  test('degrada con warning si falla la generación del resumen IA', async () => {
    mockInputs({ 'sonar-enabled': 'true', 'sonar-token': 'sonar', 'ai-api-key': 'ai-key' });
    github.getOctokit.mockReturnValue(createFakeOctokit([]));
    analyzeQuality.mockResolvedValue({
      source: 'sonarqube',
      status: 'passed',
      qualityGate: 'OK',
      reasons: [],
    });
    summarizeQualityReport.mockRejectedValue(new Error('cuota excedida'));

    await run();

    expect(core.warning).toHaveBeenCalledWith(
      expect.stringContaining('No se pudo generar el resumen IA de calidad: cuota excedida'),
    );
    expect(core.setFailed).not.toHaveBeenCalled();
  });

  test('helpers resolveDelivery, appendQualitySection y resolveReviewStatus', () => {
    const delivery = resolveDelivery(
      { repo: {}, payload: {}, sha: 'deadbeef' },
      { GITHUB_REPOSITORY: 'owner/repo', GITHUB_BASE_REF: 'main' },
    );
    expect(delivery.repository).toBe('owner/repo');
    expect(delivery.baseBranch).toBe('main');

    const withQuality = appendQualitySection(`Hola\n\n${REPORT_MARKER}`, {
      status: 'warning',
      qualityGate: 'WARN',
      metrics: { coverage: 75 },
    });
    expect(withQuality).toContain('Quality Gate: `WARN`');
    expect(withQuality.endsWith(REPORT_MARKER)).toBe(true);

    expect(
      resolveReviewStatus({
        authorshipReport: { verdict: { exceedsThreshold: false, status: 'review_required' } },
        quality: { status: 'passed' },
        sonarEnabled: true,
      }),
    ).toBe('warning');
  });
});
