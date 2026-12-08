jest.mock('@actions/core', () => ({
  getInput: jest.fn(),
  info: jest.fn(),
  warning: jest.fn(),
  setSecret: jest.fn(),
  setOutput: jest.fn(),
  setFailed: jest.fn(),
}));

jest.mock('@actions/github', () => ({
  context: {
    eventName: 'pull_request',
    sha: 'headsha123',
    repo: { owner: 'Aoex2612', repo: 'Proyecto-GPS' },
    payload: {
      pull_request: {
        number: 42,
        base: { ref: 'develop' },
        head: { ref: 'feat/hu02', sha: 'headsha123' },
      },
    },
  },
  getOctokit: jest.fn(),
}));

jest.mock('../src/quality', () => ({
  analyzeQuality: jest.fn(),
}));

const core = require('@actions/core');
const github = require('@actions/github');
const { analyzeQuality } = require('../src/quality');
const { run } = require('../src/index');

describe('HU02 - src/index.js (Orquestación de la Action)', () => {
  function setupInputs(overrides = {}) {
    const defaults = {
      'github-token': 'ghp_testtoken123',
      'threshold-ai': '50',
      'fail-on-threshold': 'true',
      'sonar-enabled': 'false',
      'fail-on-quality-gate': 'true',
    };
    const values = { ...defaults, ...overrides };
    core.getInput.mockImplementation((name) => values[name] ?? '');
  }

  function createOctokitMock({
    commits = [],
    prFiles = [],
    existingComments = [],
  } = {}) {
    const createComment = jest.fn().mockResolvedValue({ data: { id: 101 } });
    const updateComment = jest.fn().mockResolvedValue({ data: { id: 202 } });
    const listComments = jest.fn().mockResolvedValue({ data: existingComments });
    const createCommitStatus = jest.fn().mockResolvedValue({ data: { id: 303 } });
    const listCommits = jest.fn();
    const listFiles = jest.fn();

    const paginate = jest.fn(async (fn) => {
      if (fn === listCommits) return commits;
      if (fn === listFiles) return prFiles;
      return [];
    });

    return {
      paginate,
      rest: {
        pulls: { listCommits, listFiles },
        issues: { createComment, updateComment, listComments },
        repos: { createCommitStatus },
      },
    };
  }

  beforeEach(() => {
    jest.clearAllMocks();
    setupInputs();
    analyzeQuality.mockResolvedValue({
      source: 'sonarqube',
      status: 'skipped',
      reasons: ['SonarCloud deshabilitado'],
    });
    github.context.eventName = 'pull_request';
    github.context.sha = 'headsha123';
    github.context.repo = { owner: 'Aoex2612', repo: 'Proyecto-GPS' };
    github.context.payload = {
      pull_request: {
        number: 42,
        base: { ref: 'develop' },
        head: { ref: 'feat/hu02', sha: 'headsha123' },
      },
    };
  });

  test('en pull_request publica comentario y Status Check y rellena outputs', async () => {
    const client = createOctokitMock({
      commits: [
        {
          sha: 'c111111',
          author: { login: 'pablo', type: 'User' },
          committer: { login: 'pablo', type: 'User' },
          commit: {
            author: { name: 'Pablo', email: 'pablo@example.com', date: '2026-12-08T10:00:00Z' },
            committer: { name: 'Pablo', email: 'pablo@example.com', date: '2026-12-08T10:00:00Z' },
            message: 'feat: implement hu02',
          },
        },
      ],
      prFiles: [{ filename: 'src/index.js', additions: 10, patch: '@@ -1,0 +1,2 @@\n+a\n+b' }],
    });
    github.getOctokit.mockReturnValue(client);

    await run();

    expect(client.rest.issues.createComment).toHaveBeenCalledTimes(1);
    expect(client.rest.repos.createCommitStatus).toHaveBeenCalledWith(
      expect.objectContaining({
        owner: 'Aoex2612',
        repo: 'Proyecto-GPS',
        sha: 'headsha123',
        state: 'success',
      }),
    );
    expect(core.setOutput).toHaveBeenCalledWith('review-status', 'passed');
    expect(core.setOutput).toHaveBeenCalledWith('metrics-summary', expect.any(String));
    expect(core.setFailed).not.toHaveBeenCalled();
  });

  test('en pull_request actualiza comentario existente (idempotencia)', async () => {
    const client = createOctokitMock({
      existingComments: [{ id: 555, body: 'Previo\n\n<!-- ai-authorship-report -->' }],
    });
    github.getOctokit.mockReturnValue(client);

    await run();

    expect(client.rest.issues.updateComment).toHaveBeenCalledWith(
      expect.objectContaining({ comment_id: 555 }),
    );
    expect(client.rest.issues.createComment).not.toHaveBeenCalled();
  });

  test('en push sin PR publica solo el Status Check y no crea comentario', async () => {
    github.context.eventName = 'push';
    github.context.payload = {};
    const client = createOctokitMock();
    github.getOctokit.mockReturnValue(client);

    await run();

    expect(client.rest.issues.createComment).not.toHaveBeenCalled();
    expect(client.rest.repos.createCommitStatus).toHaveBeenCalledWith(
      expect.objectContaining({ sha: 'headsha123' }),
    );
  });

  test('aplica fail-on-threshold al final después de publicar comentario y check', async () => {
    setupInputs({ 'threshold-ai': '10', 'fail-on-threshold': 'true' });
    const client = createOctokitMock({
      commits: [
        {
          sha: 'ai11111',
          author: { login: 'pablo', type: 'User' },
          committer: { login: 'pablo', type: 'User' },
          commit: {
            author: { name: 'Pablo', email: 'pablo@example.com', date: '2026-12-08T10:00:00Z' },
            committer: { name: 'Pablo', email: 'pablo@example.com', date: '2026-12-08T10:00:00Z' },
            message: 'feat: helper\n\nCo-authored-by: GitHub Copilot <copilot@github.com>',
          },
        },
      ],
    });
    github.getOctokit.mockReturnValue(client);

    await run();

    expect(client.rest.issues.createComment).toHaveBeenCalledTimes(1);
    expect(client.rest.repos.createCommitStatus).toHaveBeenCalledWith(
      expect.objectContaining({ state: 'failure' }),
    );
    expect(core.setFailed).toHaveBeenCalled();
  });
});
