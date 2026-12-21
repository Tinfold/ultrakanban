import assert from 'node:assert/strict'
import { afterEach, describe, mock, test } from 'node:test'
import { createGitHubClient, GitHubError } from './github.ts'

afterEach(() => mock.restoreAll())

interface Sent {
  method: string
  path: string
  auth: string | null
  body: unknown
}

/** A client whose requests `answer` replies to: a JSON body, or a Response for another status. */
function client(answer: (sent: Sent) => unknown, token: () => string | null = () => 'stored') {
  const sent: Sent[] = []
  mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const request = {
      method: init.method!,
      path: url.replace('https://api.github.com', ''),
      auth: new Headers(init.headers).get('authorization'),
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    }
    sent.push(request)
    const reply = answer(request)
    return reply instanceof Response ? reply : Response.json(reply)
  })
  return { github: createGitHubClient(token), sent }
}

const pullRequest = {
  state: 'open',
  merged: false,
  draft: false,
  title: 'A change',
  mergeable: true,
  mergeable_state: 'clean',
  base: { ref: 'main' },
  head: { ref: 'feature', sha: 'abc', repo: null },
}

describe('GitHub client', () => {
  test('uses the stored token until it is reset', async () => {
    let stored = 'first'
    const { github, sent } = client(
      () => ({ login: 'octocat' }),
      () => stored,
    )
    assert.equal(await github.auth(), 'board')
    assert.deepEqual(await github.account(), { login: 'octocat', error: null })
    stored = 'second'
    await github.account()
    assert.equal(sent.length, 1)
    github.resetAuth()
    await github.account()
    assert.equal(sent[1].auth, 'Bearer second')
    assert.equal(await github.verifyToken('other'), 'octocat')
    assert.equal(sent[2].auth, 'Bearer other')
  })

  test('falls back to the token in the environment', async () => {
    const before = process.env.GITHUB_TOKEN
    process.env.GITHUB_TOKEN = 'from-env'
    try {
      const { github } = client(
        () => ({}),
        () => null,
      )
      assert.equal(await github.auth(), 'env')
    } finally {
      if (before === undefined) delete process.env.GITHUB_TOKEN
      else process.env.GITHUB_TOKEN = before
    }
  })

  test("reports GitHub's reasons for an error, and asks for the login again after one", async () => {
    let fail = true
    const { github } = client(() =>
      fail
        ? Response.json({ message: 'Bad', errors: ['one', { message: 'two' }, {}] }, { status: 422 })
        : { login: 'octocat' },
    )
    assert.deepEqual(await github.account(), { login: null, error: 'Bad: one: two (GET /user)' })
    fail = false
    assert.deepEqual(await github.account(), { login: 'octocat', error: null })
  })

  test('reports the status when an error has no JSON', async () => {
    const { github } = client(() => new Response('oops', { status: 500 }))
    await assert.rejects(github.defaultBranch('o/r'), (error: GitHubError) => {
      assert.equal(error.status, 500)
      assert.equal(error.message, 'GitHub responded 500 (GET /repos/o/r)')
      return true
    })
  })

  test('reads a pull request and its status', async () => {
    let data = { ...pullRequest }
    const { github } = client(() => data)
    const found = await github.getPullRequest('o/r', 1)
    assert.equal(found.headRepo, null)
    assert.equal(found.headSha, 'abc')
    const status = () => github.fetchPullRequestStatus('https://github.com/o/r/pull/1')
    assert.deepEqual(await status(), { state: 'open', title: 'A change', conflicts: false, headSha: 'abc' })
    data = { ...pullRequest, draft: true, mergeable: null as never }
    assert.partialDeepStrictEqual(await status(), { state: 'draft', conflicts: null })
    data = { ...pullRequest, state: 'closed' }
    assert.equal((await status()).state, 'closed')
    data = { ...pullRequest, state: 'closed', merged: true }
    assert.equal((await status()).state, 'merged')
    await assert.rejects(github.fetchPullRequestStatus('https://example.com'), /Not a pull request URL/)
  })

  test('reads checks, statuses and annotations', async () => {
    const run = { id: 1, name: 'test', status: 'completed', conclusion: 'failure', details_url: null, html_url: 'u' }
    const { github, sent } = client(({ path }) => {
      if (path.includes('/annotations')) {
        return [{ annotation_level: null, title: '', message: null, path: '', start_line: null }]
      }
      if (path.includes('/status?')) {
        return { statuses: [{ context: 'ci', state: 'success', description: null, target_url: 't' }] }
      }
      return { check_runs: path.endsWith('&page=1') ? Array(100).fill(run) : [run] }
    })
    const runs = await github.listCheckRuns('o/r', 'abc')
    assert.equal(runs.length, 101)
    assert.equal(sent.length, 2)
    assert.deepEqual(runs[0].output, { title: null, summary: null, annotationsCount: 0 })
    assert.equal(runs[0].detailsUrl, 'u')
    assert.deepEqual(await github.listCommitStatuses('o/r', 'abc'), [
      { context: 'ci', state: 'success', description: null, targetUrl: 't' },
    ])
    assert.deepEqual(await github.listCheckRunAnnotations('o/r', 1), [
      { level: 'notice', title: null, message: '', path: null, line: null },
    ])
  })

  test('creates repositories for the user or an organization', async () => {
    const { github, sent } = client(({ path }) =>
      path === '/user' ? { login: 'Octocat' } : { full_name: 'o/r', html_url: 'u' },
    )
    assert.deepEqual(await github.createRepository({ name: 'r', private: true }), { repo: 'o/r', url: 'u' })
    await github.createRepository({ owner: 'octocat', name: 'r', private: true })
    await github.createRepository({ owner: 'acme', name: 'r', private: false })
    assert.deepEqual(
      sent.filter((request) => request.method === 'POST').map((request) => request.path),
      ['/user/repos', '/user/repos', '/orgs/acme/repos'],
    )
  })

  test('lists files and open pull requests page by page', async () => {
    const { github } = client(({ path }) =>
      path.includes('/files') ? [{ filename: 'a.ts' }] : Array(100).fill({ number: 2 }),
    )
    assert.deepEqual(await github.listPullRequestFiles('o/r', 1), ['a.ts'])
    // Stops after three pages
    assert.equal((await github.listPullRequestsInto('o/r', 'main')).length, 300)
  })

  test('compares commits and reads which merge methods are allowed', async () => {
    let status = 'ahead'
    const { github } = client(({ path }) => (path.includes('/compare/') ? { status } : { allow_squash_merge: false }))
    assert.equal(await github.containsCommit('o/r', 'head', 'base'), true)
    status = 'diverged'
    assert.equal(await github.containsCommit('o/r', 'head', 'base'), false)
    assert.deepEqual(await github.mergeMethods('o/r'), ['merge', 'rebase'])
  })

  test('merges, retargets and comments', async () => {
    const { github, sent } = client(({ method }) =>
      method === 'POST' ? { html_url: 'u' } : new Response(null, { status: 204 }),
    )
    await github.mergePullRequest('o/r', 1, { method: 'squash', sha: 'abc' })
    await github.setPullRequestBase('o/r', 1, 'main')
    assert.equal(await github.commentOnPullRequest('o/r', 1, 'hello'), 'u')
    assert.deepEqual(
      sent.map(({ method, path, body }) => [method, path, body]),
      [
        ['PUT', '/repos/o/r/pulls/1/merge', { merge_method: 'squash', sha: 'abc' }],
        ['PATCH', '/repos/o/r/pulls/1', { base: 'main' }],
        ['POST', '/repos/o/r/issues/1/comments', { body: 'hello' }],
      ],
    )
  })

  test('reads and deletes branches, keeping the slashes in their names', async () => {
    let status = 200
    const { github, sent } = client(({ method }) => {
      if (method === 'DELETE') return new Response(null, { status: 204 })
      return Response.json({ object: { sha: 'abc' } }, { status })
    })
    assert.equal(await github.branchSha('o/r', 'agent/a#b'), 'abc')
    assert.equal(sent[0].path, '/repos/o/r/git/ref/heads/agent/a%23b')
    status = 404
    assert.equal(await github.branchSha('o/r', 'gone'), null)
    status = 500
    await assert.rejects(github.branchSha('o/r', 'main'), GitHubError)
    await github.deleteBranch('o/r', 'agent/x')
    assert.equal(sent.at(-1)!.path, '/repos/o/r/git/refs/heads/agent/x')
  })
})
