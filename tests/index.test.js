/**
 * Tests de integración de HU02 en el entrypoint de la Action.
 *
 * Simulan los eventos de GitHub y el cliente Octokit para verificar que:
 * - en una PR se publica/actualiza el comentario y el Status Check;
 * - en un push solo se publica el Status Check;
 * - el comentario es idempotente gracias a `REPORT_MARKER`;
 * - los bloqueos configurados se aplican al final, tras publicar.
 */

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
    eventName: undefined,
    payload: {},
    repo: { owner: '', repo: '' },
  },
  paginate: jest.fn(),
}));

jest.mock('../src/quality', () => ({
  analyzeQuality: jest.fn(),
}));

jest.mock('../src/classifier', () => ({
  detectAuthorship: jest.fn(),
}));

jest.mock('../src/auth/github-client', () => ({
  createGitHubClient: jest.fn(),
}));

const core = require('@actions/core');
const github = require('@actions/github');
const { analyzeQuality } = require('../src/quality');
const { detectAuthorship } = require('../src/classifier');
const { createGitHubClient } = require('../src/auth/github-client');
const { run } = require('../src/index');
const { REPORT_MARKER } = require('../src/reporter/pr-notifier');

/**
 * Configura los inputs simulados de la Action.
 * @param {object} [overrides]
 */
function mockInputs(overrides = {}) {
  const inputs = {
    'github-token': 'github-token',
    'threshold-ai': '50',
    ...overrides,
  };
  core.getInput.mockImplementation((name) => inputs[name] || '');
}

/**
 * Crea un cliente Octokit mínimo con todas las llamadas usadas por el flujo.
 * @param {object} [options]
 * @returns {object}
 */
function createClient({ existingComments = [], statusError = null } = {}) {
  return {
    rest: {
      pulls: {
        listCommits: jest.fn().mockResolvedValue({
          data: [{ sha: 'commit-1' }],
        }),
      },
      repos: {
        listCommits: jest.fn().mockResolvedValue({
          data: [{ sha: 'commit-push' }],
        }),
        getCommit: jest.fn().mockResolvedValue({
          data: { files: [{ filename: 'src/ia.js', patch: '@@ -1 +1,2 @@\n+a\n+b' }] },
        }),
        createCommitStatus: statusError
          ? jest.fn().mockRejectedValue(statusError)
          : jest.fn().mockResolvedValue({ data: { id: 99 } }),
      },
      issues: {
        listComments: jest.fn().mockResolvedValue({ data: existingComments }),
        createComment: jest.fn().mockResolvedValue({ data: { id: 10 } }),
        updateComment: jest.fn().mockResolvedValue({ data: { id: 55 } }),
      },
    },
  };
}

/**
 * Construye una detección de autoría de ejemplo.
 * @param {object} [overrides]
 * @returns {object}
 */
function createAuthorship(overrides = {}) {
  const base = {
    delivery: {
      repository: 'Aoex2612/Proyecto-GPS',
      pullRequest: 7,
      baseBranch: 'develop',
      headBranch: 'feature',
      commitSha: 'headsha',
    },
    authorship: {
      human: 1,
      aiAssisted: 1,
      unknown: 0,
      total: 2,
      percentage: { human: 50, aiAssisted: 50, unknown: 0 },
      lines: { human: 10, aiAssisted: 5, unknown: 0, total: 15 },
    },
    verdict: { status: 'passed', exceedsThreshold: false, reasons: [] },
    thresholdAi: 50,
    contributions: [
      {
        sha: 'commit-1',
        author: { name: 'Ana' },
        origin: 'human',
        rule: 'no-ai-evidence',
        reason: 'Commit humano',
        files: [{ filename: 'src/humano.js', patch: '@@ -1 +1 @@\n+hola' }],
      },
      {
        sha: 'commit-2',
        author: { name: 'Copilot' },
        origin: 'ai_assisted',
        rule: 'ai-trailer',
        reason: 'Trailer de IA',
        files: [{ filename: 'src/ia.js', patch: '@@ -1 +1,2 @@\n+a\n+b' }],
      },
    ],
  };

  return {
    ...base,
    ...overrides,
    authorship: { ...base.authorship, ...(overrides.authorship || {}) },
    verdict: { ...base.verdict, ...(overrides.verdict || {}) },
  };
}

/**
 * Configura el contexto de una Pull Request.
 * @returns {void}
 */
function setPullRequestContext() {
  github.context.eventName = 'pull_request';
  github.context.payload = {
    number: 7,
    repository: {
      full_name: 'Aoex2612/Proyecto-GPS',
      name: 'Proyecto-GPS',
      owner: { login: 'Aoex2612' },
    },
    pull_request: {
      number: 7,
      head: { sha: 'headsha', ref: 'feature' },
      base: { ref: 'develop' },
    },
  };
}

describe('HU02 - Integración en la GitHub Action', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockInputs();
    github.context.eventName = undefined;
    github.context.payload = {};
    github.context.repo = { owner: '', repo: '' };
    github.paginate.mockImplementation(async (method, params) => {
      const response = await method(params);
      return response.data;
    });
    analyzeQuality.mockResolvedValue({
      status: 'passed',
      qualityGate: 'OK',
      metrics: {},
      issues: [],
      thresholds: {},
      reasons: [],
    });
    detectAuthorship.mockReturnValue(createAuthorship());
  });

  test('en una PR publica el comentario y el Status Check', async () => {
    setPullRequestContext();
    const client = createClient();
    createGitHubClient.mockReturnValue(client);

    await run();

    expect(github.paginate).toHaveBeenCalledWith(client.rest.pulls.listCommits, {
      owner: 'Aoex2612',
      repo: 'Proyecto-GPS',
      pull_number: 7,
      per_page: 100,
    });
    expect(client.rest.issues.createComment).toHaveBeenCalledWith(
      expect.objectContaining({
        owner: 'Aoex2612',
        repo: 'Proyecto-GPS',
        issue_number: 7,
        body: expect.stringContaining(REPORT_MARKER),
      }),
    );
    expect(client.rest.issues.createComment.mock.calls[0][0].body).toContain(
      'Resultado del análisis de la entrega',
    );
    expect(client.rest.repos.createCommitStatus).toHaveBeenCalledWith(
      expect.objectContaining({
        owner: 'Aoex2612',
        repo: 'Proyecto-GPS',
        sha: 'headsha',
        state: 'success',
        context: 'AI Authorship & Quality Gate',
      }),
    );
    expect(core.setOutput).toHaveBeenCalledWith('review-status', 'passed');
    expect(core.setOutput).toHaveBeenCalledWith(
      'metrics-summary',
      expect.stringContaining('"status":"passed"'),
    );
    expect(core.setFailed).not.toHaveBeenCalled();
  });

  test('en un push sin PR solo publica el Status Check', async () => {
    github.context.eventName = 'push';
    github.context.payload = {
      ref: 'refs/heads/develop',
      after: 'pushsha',
      repository: {
        full_name: 'Aoex2612/Proyecto-GPS',
        name: 'Proyecto-GPS',
        owner: { login: 'Aoex2612' },
      },
    };
    const client = createClient();
    createGitHubClient.mockReturnValue(client);

    await run();

    expect(github.paginate).toHaveBeenCalledWith(client.rest.repos.listCommits, {
      owner: 'Aoex2612',
      repo: 'Proyecto-GPS',
      sha: 'pushsha',
      per_page: 100,
    });
    expect(client.rest.issues.createComment).not.toHaveBeenCalled();
    expect(client.rest.issues.updateComment).not.toHaveBeenCalled();
    expect(client.rest.repos.createCommitStatus).toHaveBeenCalledWith(
      expect.objectContaining({ sha: 'pushsha', state: 'success' }),
    );
    expect(core.setFailed).not.toHaveBeenCalled();
  });

  test('actualiza el comentario existente en lugar de duplicarlo', async () => {
    setPullRequestContext();
    const client = createClient({
      existingComments: [{ id: 55, body: `Informe previo\n\n${REPORT_MARKER}` }],
    });
    createGitHubClient.mockReturnValue(client);

    await run();

    expect(client.rest.issues.updateComment).toHaveBeenCalledWith(
      expect.objectContaining({
        comment_id: 55,
        body: expect.stringContaining(REPORT_MARKER),
      }),
    );
    expect(client.rest.issues.createComment).not.toHaveBeenCalled();
  });

  test('publica failure y falla al final cuando se supera el umbral', async () => {
    setPullRequestContext();
    detectAuthorship.mockReturnValue(
      createAuthorship({
        authorship: {
          human: 0,
          aiAssisted: 5,
          unknown: 0,
          total: 5,
          percentage: { human: 0, aiAssisted: 100, unknown: 0 },
        },
        verdict: { status: 'review_required', exceedsThreshold: true, reasons: [] },
      }),
    );
    const client = createClient();
    createGitHubClient.mockReturnValue(client);

    await run();

    expect(client.rest.repos.createCommitStatus).toHaveBeenCalledWith(
      expect.objectContaining({ state: 'failure' }),
    );
    expect(core.setFailed).toHaveBeenCalledWith(expect.stringContaining('umbral'));
    expect(core.setFailed.mock.invocationCallOrder[0]).toBeGreaterThan(
      client.rest.repos.createCommitStatus.mock.invocationCallOrder[0],
    );
  });

  test('un fallo del Status Check no impide publicar el comentario', async () => {
    setPullRequestContext();
    const client = createClient({ statusError: new Error('API caída') });
    createGitHubClient.mockReturnValue(client);

    await run();

    expect(client.rest.issues.createComment).toHaveBeenCalled();
    expect(client.rest.repos.createCommitStatus).toHaveBeenCalled();
    expect(core.warning).toHaveBeenCalledWith(
      expect.stringContaining('No se pudo publicar el Status Check'),
    );
    expect(core.setFailed).not.toHaveBeenCalled();
  });
});
