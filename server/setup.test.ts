import assert from 'node:assert/strict'
import { describe, mock, test } from 'node:test'
import type { AgentHost, SetupStatus } from '../shared/domain.ts'
import { AGENT_API_KEY_TIMEOUT_MS } from './store/agent-api-key.ts'
import { AGENT_LOGIN_TIMEOUT_MS, type SupervisorAgentLogin } from './store/setup.ts'
import { app, call, github } from './test-app.ts'

describe('Setup', () => {
  const setup = async () => (await call<SetupStatus>('GET', '/system/setup')).body
  const checkIn = (body: Record<string, unknown> = { runsIn: 'container' }) =>
    call<AgentHost>('POST', '/system/agents', body, 'agent-supervisor')
  const report = (body: Record<string, unknown>) =>
    call<SupervisorAgentLogin>('POST', '/system/agents/login/status', body, 'agent-supervisor')

  test('takes a GitHub token for the board, checked with GitHub and never sent back', async () => {
    github.auth = null
    assert.deepEqual((await setup()).github, { auth: null, login: null, error: 'No GitHub token' })

    const refused = await call('PUT', '/system/github-token', { token: 'bad' })
    assert.equal(refused.status, 400)
    assert.equal((await setup()).github.auth, null)

    const set = await call<SetupStatus>('PUT', '/system/github-token', { token: 'ghp_good' })
    assert.equal(set.status, 200)
    assert.deepEqual(set.body.github, { auth: 'board', login: 'octocat', error: null })
    assert.ok(!JSON.stringify(await setup()).includes('ghp_good'))
    assert.equal((await call<{ auth: string }>('GET', '/github')).body.auth, 'board')

    assert.equal((await call<SetupStatus>('DELETE', '/system/github-token')).body.github.auth, null)
    github.auth = 'env'
  })

  test('shows what the agent supervisor last reported', async () => {
    assert.equal((await setup()).agents.seenAt, null)
    const reported = await checkIn({
      runsIn: 'machine',
      githubLogin: 'octocat',
      claudeAccount: 'me@example.com',
      gitIdentity: 'Octo Cat <octocat@example.com>',
    })
    assert.equal(reported.status, 200)
    const { agents, serverTime } = await setup()
    assert.ok(agents.seenAt)
    // The page judges the check-in by the server's clock, which can be off from the browser's.
    assert.ok(Date.parse(serverTime) >= Date.parse(agents.seenAt))
    assert.deepEqual(
      [agents.runsIn, agents.githubLogin, agents.claudeAccount, agents.gitIdentity, agents.login],
      ['machine', 'octocat', 'me@example.com', 'Octo Cat <octocat@example.com>', null],
    )
    assert.equal((await checkIn({ runsIn: 'somewhere' })).status, 400)
  })

  test('relays a Claude login: the sign-in link to the page, the code back to the supervisor', async () => {
    assert.equal((await report({ state: 'waiting' })).status, 409)

    const requested = await call<AgentHost>('POST', '/system/agents/login', { kind: 'claude' })
    assert.equal(requested.status, 202)
    assert.equal(requested.body.login?.state, 'requested')
    assert.equal((await checkIn()).body.login?.kind, 'claude')
    assert.equal((await call('POST', '/system/agents/login', { kind: 'github' })).status, 409)
    // No code before the supervisor has shown the link.
    assert.equal((await call('POST', '/system/agents/login/code', { code: 'abc' })).status, 409)

    const url = 'https://claude.com/cai/oauth/authorize?code=true'
    assert.equal((await report({ state: 'waiting', url })).body.url, url)
    const sent = await call<AgentHost>('POST', '/system/agents/login/code', { code: 'abc#state' })
    assert.deepEqual([sent.body.login?.codeSent, 'code' in sent.body.login!], [true, false])
    assert.equal((await call<SupervisorAgentLogin>('GET', '/system/agents/login')).body.code, 'abc#state')

    const checking = await report({ state: 'checking' })
    assert.deepEqual([checking.body.code, checking.body.codeSent], [null, false])
    assert.equal((await report({ state: 'waiting' })).status, 409)
    assert.equal((await report({ state: 'done', message: 'Logged in as me@example.com' })).body.state, 'done')
    // Over: the supervisor's reports are turned down, and a new login can be asked for.
    assert.equal((await report({ state: 'failed' })).status, 409)
    assert.equal((await call('POST', '/system/agents/login', { kind: 'github' })).status, 202)
  })

  test('cancelling a login stops the supervisor reporting on it', async () => {
    await call('DELETE', '/system/agents/login')
    await call('POST', '/system/agents/login', { kind: 'github' })
    const waiting = await report({ state: 'waiting', url: 'https://github.com/login/device', userCode: 'B8BA-9179' })
    assert.equal(waiting.body.userCode, 'B8BA-9179')
    // GitHub's login takes no code from the page.
    assert.equal((await call('POST', '/system/agents/login/code', { code: 'abc' })).status, 409)

    assert.equal((await call<AgentHost>('DELETE', '/system/agents/login')).body.login, null)
    assert.equal((await report({ state: 'done' })).status, 409)
    assert.equal((await call('GET', '/system/agents/login')).body, null)
  })

  test('a login that runs out of time shows as failed, so the page stops waiting for it', async () => {
    await call('DELETE', '/system/agents/login')
    await call('POST', '/system/agents/login', { kind: 'github' })
    await report({ state: 'waiting', url: 'https://github.com/login/device', userCode: 'B8BA-9179' })

    mock.timers.enable({ apis: ['Date'], now: Date.now() + AGENT_LOGIN_TIMEOUT_MS })
    try {
      const login = (await setup()).agents.login!
      assert.equal(login.state, 'failed')
      assert.match(login.message!, /didn’t finish within 15 minutes/)
      // The supervisor sees it too, and stops its command; a last report is turned down.
      assert.equal((await call<SupervisorAgentLogin>('GET', '/system/agents/login')).body.state, 'failed')
      assert.equal((await report({ state: 'done', message: 'Logged in to GitHub as octocat.' })).status, 409)
      // Another login can start.
      const next = await call<AgentHost>('POST', '/system/agents/login', { kind: 'github' })
      assert.equal(next.status, 202)
      assert.equal(next.body.login!.state, 'requested')
    } finally {
      mock.timers.reset()
    }
  })

  test('a login the supervisor never starts shows as failed after a while', async () => {
    await call('DELETE', '/system/agents/login')
    await call('POST', '/system/agents/login', { kind: 'claude' })
    mock.timers.enable({ apis: ['Date'], now: Date.now() + AGENT_LOGIN_TIMEOUT_MS })
    try {
      const login = (await setup()).agents.login!
      assert.equal(login.state, 'failed')
      assert.match(login.message!, /didn’t start the login/)
    } finally {
      mock.timers.reset()
    }
  })

  describe('the agents’ API key', () => {
    const path = '/system/agents/api-key'
    const take = () => call<{ action: string; key: string | null }>('POST', `${path}/take`, {}, 'agent-supervisor')
    const done = (body: Record<string, unknown>) => call('POST', `${path}/status`, body, 'agent-supervisor')
    const change = async () => (await setup()).agents.apiKeyChange

    test('is passed to the supervisor once, and in no other answer', async () => {
      assert.equal((await take()).status, 409)
      const key = 'sk-ant-api03-secret_Key-1'
      const asked = await call<AgentHost>('PUT', path, { key: ` ${key} ` })
      assert.equal(asked.status, 202)
      assert.equal(asked.body.apiKeyChange?.state, 'requested')
      const answers = [asked.body, await setup(), (await call('GET', path)).body, (await checkIn()).body]
      assert.ok(!JSON.stringify(answers).includes('secret_Key'))

      const taken = await take()
      assert.deepEqual([taken.body.action, taken.body.key], ['save', key])
      assert.equal((await take()).status, 409)
      assert.equal((await change())?.state, 'applying')

      await checkIn({ runsIn: 'machine', apiKey: true, apiKeySource: 'app' })
      assert.equal((await done({ state: 'done' })).status, 200)
      const { agents } = await setup()
      assert.deepEqual([agents.apiKey, agents.apiKeySource, agents.apiKeyChange?.state], [true, 'app', 'done'])
      assert.equal((await done({ state: 'done' })).status, 409)
    })

    test('is removed, and says why a change failed', async () => {
      assert.equal((await call('DELETE', path)).status, 202)
      const taken = await take()
      assert.deepEqual([taken.body.action, taken.body.key], ['remove', null])
      await done({ state: 'failed', message: 'No space left' })
      assert.deepEqual([(await change())?.state, (await change())?.message], ['failed', 'No space left'])
    })

    test('is dropped when no supervisor takes it', async () => {
      mock.timers.enable({ apis: ['setTimeout'] })
      try {
        await call('PUT', path, { key: 'sk-ant-late' })
        mock.timers.tick(AGENT_API_KEY_TIMEOUT_MS)
      } finally {
        mock.timers.reset()
      }
      assert.equal((await change())?.state, 'failed')
      assert.equal((await take()).status, 409)
    })

    test('has as long again once the supervisor took it', async () => {
      mock.timers.enable({ apis: ['setTimeout'] })
      try {
        await call('PUT', path, { key: 'sk-ant-slow' })
        mock.timers.tick(AGENT_API_KEY_TIMEOUT_MS - 1000)
        await take()
        mock.timers.tick(AGENT_API_KEY_TIMEOUT_MS - 1000)
        assert.equal((await done({ state: 'done', message: 'Not checked' })).status, 200)
      } finally {
        mock.timers.reset()
      }
      assert.deepEqual([(await change())?.state, (await change())?.message], ['done', 'Not checked'])
    })

    test('can’t be used up by another website', async () => {
      await call('PUT', path, { key: 'sk-ant-kept' })
      const headers = { 'Content-Type': 'text/plain', Origin: 'https://example.com' }
      assert.equal((await app.request(`/api${path}/take`, { method: 'POST', headers })).status, 400)
      assert.equal((await take()).body.key, 'sk-ant-kept')
      await done({ state: 'done' })
    })

    test('has to look like one, and an older supervisor’s is its environment’s', async () => {
      for (const key of ['', 'ghp_token', 'sk-ant-"\nurl = "http://x"']) {
        assert.equal((await call('PUT', path, { key })).status, 400)
      }
      assert.equal((await checkIn({ runsIn: 'machine', apiKey: true })).body.apiKeySource, 'env')
      assert.equal((await checkIn({ runsIn: 'machine', apiKeySource: 'app' })).body.apiKeySource, null)
    })
  })
})
