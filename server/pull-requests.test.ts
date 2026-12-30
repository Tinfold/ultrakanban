import assert from 'node:assert/strict'
import { beforeEach, describe, test } from 'node:test'
import {
  type Activity,
  type ApiErrorBody,
  AGENT_MAX_CONCURRENCY,
  agentWorkerName,
  type BoardDetail,
  type BoardSummary,
  type Ticket,
} from '../shared/domain.ts'
import type { BoardExport } from '../shared/schemas.ts'
import { subscribeWake } from './events.ts'
import { FIX_CONFLICTS_COMMENT } from './store/tickets.ts'
import {
  addTicket,
  annotationReads,
  annotations,
  boardId,
  call,
  checkRuns,
  github,
  prComments,
  pullRequestStatuses,
  ticketsIn,
  useBoard,
} from './test-app.ts'

describe('pull request workflow', () => {
  const PR = 'https://github.com/acme/app/pull/42'

  beforeEach(async () => {
    const { body } = await call<{ id: string }>('POST', '/boards', {
      name: 'Workflow',
      columns: ['Todo', 'In progress', 'Review', 'Done'],
      reviewColumn: 'Review',
      doneColumn: 'Done',
    })
    useBoard(body.id)
  })

  test('done requires a merged pull request unless forced', async () => {
    const ticket = await addTicket({ title: 'A' })

    const blocked = await call<{ error: { code: string } }>('POST', `/tickets/${ticket.id}/move`, { column: 'Done' })
    const claimBlocked = await call('POST', `/tickets/${ticket.id}/claim`, { agent: 'a', moveTo: 'Done' })
    const createBlocked = await call('POST', `/boards/${boardId}/tickets`, { title: 'B', column: 'Done' })
    const forced = await call<Ticket>('POST', `/tickets/${ticket.id}/move`, { column: 'Done', force: true })

    assert.equal(blocked.status, 409)
    assert.equal(blocked.body.error.code, 'pull_request_not_merged')
    assert.equal(claimBlocked.status, 409)
    assert.equal(createBlocked.status, 409)
    assert.equal(forced.status, 200)
  })

  test('agents submit for review, and merging moves the ticket to done', async () => {
    const ticket = await addTicket({ title: 'A' })
    await call('POST', `/boards/${boardId}/tickets/claim-next`, { agent: 'a', column: 'Todo', moveTo: 'In progress' })

    const stolen = await call('POST', `/tickets/${ticket.id}/review`, { agent: 'b', pullRequest: PR })
    const invalid = await call('POST', `/tickets/${ticket.id}/review`, { agent: 'a', pullRequest: 'https://x.dev/1' })
    const review = await call<Ticket>('POST', `/tickets/${ticket.id}/review`, {
      agent: 'a',
      pullRequest: `${PR}/files`,
      comment: 'Added the thing. Screenshots are in the PR.',
    })
    assert.equal(stolen.status, 409)
    assert.equal(invalid.status, 400)
    assert.equal((await ticketsIn('Review'))[0].id, ticket.id)
    assert.deepEqual(
      {
        url: review.body.pullRequest?.url,
        repo: review.body.pullRequest?.repo,
        number: review.body.pullRequest?.number,
      },
      { url: PR, repo: 'acme/app', number: 42 },
    )

    const open = await call<Ticket>('POST', `/tickets/${ticket.id}/pull-request/sync`)
    assert.equal(open.body.pullRequest?.state, 'open')
    assert.equal((await ticketsIn('Review'))[0].id, ticket.id)

    pullRequestStatuses.set(PR, { state: 'merged', title: 'Some PR' })
    const merged = await call<Ticket>('POST', `/tickets/${ticket.id}/pull-request/sync`)
    const { body: activity } = await call<Activity[]>('GET', `/tickets/${ticket.id}/activity`)

    assert.equal(merged.body.pullRequest?.state, 'merged')
    assert.equal((await ticketsIn('Done'))[0].id, ticket.id)
    assert.deepEqual(
      activity.map((entry) => [entry.actor, entry.type === 'pull_request' ? entry.data.event : entry.type]),
      [
        ['tester', 'created'],
        ['a', 'claimed'],
        ['a', 'moved'],
        ['a', 'linked'],
        ['a', 'moved'],
        ['a', 'comment'],
        ['github', 'merged'],
        ['github', 'moved'],
      ],
    )
    pullRequestStatuses.clear()
  })

  test('question tickets are answered with a comment and closed without a pull request', async () => {
    const task = await addTicket({ title: 'A task' })
    const question = await addTicket({ title: 'Why?', tags: ['Question'] })

    const noPullRequest = await call<ApiErrorBody>('POST', `/tickets/${task.id}/review`, { agent: 'a', comment: 'Hi' })
    const noAnswer = await call<ApiErrorBody>('POST', `/tickets/${question.id}/review`, { agent: 'a' })
    const answered = await call<Ticket>('POST', `/tickets/${question.id}/review`, {
      agent: 'a',
      comment: 'Because of the cache.',
    })
    assert.equal(noPullRequest.status, 400)
    assert.equal(noAnswer.status, 400)
    assert.equal(answered.status, 200)
    assert.equal(answered.body.pullRequest, null)
    assert.deepEqual(
      (await ticketsIn('Review')).map((ticket) => ticket.id),
      [question.id],
    )
    const { body: activity } = await call<Activity[]>('GET', `/tickets/${question.id}/activity`)
    assert.equal(activity.at(-1)?.type, 'comment')

    const closed = await call<Ticket>('POST', `/tickets/${question.id}/move`, { column: 'Done' })
    const taskBlocked = await call<ApiErrorBody>('POST', `/tickets/${task.id}/move`, { column: 'Done' })
    assert.equal(closed.status, 200)
    assert.equal((await ticketsIn('Done'))[0].id, question.id)
    assert.equal(taskBlocked.status, 409)
  })

  test('a question ticket takes no pull request, from any endpoint', async () => {
    const question = await addTicket({ title: 'Why?', tags: ['question'] })

    const refused = [
      await call<ApiErrorBody>('POST', `/tickets/${question.id}/review`, {
        agent: 'a',
        comment: 'Because.',
        pullRequest: PR,
      }),
      await call<ApiErrorBody>('PATCH', `/tickets/${question.id}`, { pullRequest: PR }),
      await call<ApiErrorBody>('POST', `/boards/${boardId}/tickets`, {
        title: 'How?',
        tags: ['question'],
        pullRequest: PR,
      }),
    ]

    for (const { status, body } of refused) {
      assert.equal(status, 400)
      assert.match(body.error.message, /answered in the comment, without a pull request; remove the "question" tag/)
    }
    const { body: after } = await call<Ticket>('GET', `/tickets/${question.id}`)
    assert.equal(after.pullRequest, null)
    assert.equal(after.assignee, null)
    assert.equal((await ticketsIn('Review')).length, 0)
  })

  test('an import restores a question that already has a pull request', async () => {
    await addTicket({ title: 'How?', tags: ['bug'], pullRequest: PR })
    const { body: exported } = await call<BoardExport>('GET', `/boards/${boardId}/export`)
    exported.tags[0].name = 'question'
    exported.tickets[0].tags = ['question']

    const { status, body: board } = await call<BoardSummary>('POST', '/boards/import', exported)

    assert.equal(status, 201)
    useBoard(board.id)
    const [restored] = (await call<BoardDetail>('GET', `/boards/${board.id}`)).body.tickets
    assert.equal(restored.pullRequest?.url, PR)
  })

  test("a ticket with a pull request can't be tagged as a question", async () => {
    const ticket = await addTicket({ title: 'A', tags: ['bug'], pullRequest: PR })

    const tagged = await call<ApiErrorBody>('PATCH', `/tickets/${ticket.id}`, { tags: ['bug', 'Question'] })
    const bulk = await call<ApiErrorBody>('POST', `/boards/${boardId}/tickets/bulk`, {
      tickets: [ticket.id],
      addTags: ['question'],
    })
    const renamed = await call<ApiErrorBody>('PATCH', `/tags/${ticket.tagIds[0]}`, { name: 'question' })

    assert.deepEqual([tagged.status, bulk.status, renamed.status], [400, 400, 400])
    const { body: after } = await call<Ticket>('GET', `/tickets/${ticket.id}`)
    assert.deepEqual(after.tagIds, ticket.tagIds)

    // Unlinking the pull request in the same request makes it a question.
    const unlinked = await call<Ticket>('PATCH', `/tickets/${ticket.id}`, { tags: ['question'], pullRequest: null })
    assert.equal(unlinked.status, 200)
    assert.equal(unlinked.body.pullRequest, null)
  })

  test('tracks whether the pull request has merge conflicts', async () => {
    const url = 'https://github.com/acme/app/pull/77'
    const ticket = await addTicket({ title: 'A', pullRequest: url })
    const sync = async () =>
      (await call<Ticket>('POST', `/tickets/${ticket.id}/pull-request/sync`)).body.pullRequest?.conflicts

    assert.equal(ticket.pullRequest?.conflicts, false)
    pullRequestStatuses.set(url, { state: 'open', title: 'Some PR', conflicts: true })
    assert.equal(await sync(), true)
    // GitHub hasn't worked it out yet: the last answer stands.
    pullRequestStatuses.set(url, { state: 'open', title: 'Some PR', conflicts: null })
    assert.equal(await sync(), true)
    pullRequestStatuses.set(url, { state: 'open', title: 'Some PR', conflicts: false })
    assert.equal(await sync(), false)
    pullRequestStatuses.set(url, { state: 'draft', title: 'Some PR', conflicts: true })
    assert.equal(await sync(), true)
    pullRequestStatuses.set(url, { state: 'closed', title: 'Some PR', conflicts: true })
    assert.equal(await sync(), false)
    pullRequestStatuses.clear()
  })

  test('tracks the combined status of the pull request checks', async () => {
    const url = 'https://github.com/acme/app/pull/78'
    const ticket = await addTicket({ title: 'A', pullRequest: url })
    const sync = async () =>
      (await call<Ticket>('POST', `/tickets/${ticket.id}/pull-request/sync`)).body.pullRequest?.checks

    const run = (conclusion: string | null) => ({
      id: 1,
      name: 'test',
      status: conclusion ? 'completed' : 'in_progress',
      conclusion,
      detailsUrl: null,
      output: { title: null, summary: null, annotationsCount: 0 },
    })

    assert.equal(ticket.pullRequest?.checks, null)
    checkRuns.set('acme/app@head', [run(null)])
    assert.equal(await sync(), 'pending')
    checkRuns.set('acme/app@head', [run('failure')])
    assert.equal(await sync(), 'failing')
    // GitHub lists no checks for the commit yet: the last answer stands.
    checkRuns.delete('acme/app@head')
    assert.equal(await sync(), 'failing')
    checkRuns.set('acme/app@head', [run('success')])
    assert.equal(await sync(), 'passing')
    pullRequestStatuses.set(url, { state: 'closed', title: 'Some PR' })
    assert.equal(await sync(), null)
    pullRequestStatuses.clear()
    checkRuns.clear()
  })

  test('reads why every failing check failed while each failed because of billing', async () => {
    const url = 'https://github.com/acme/app/pull/79'
    const ticket = await addTicket({ title: 'A', pullRequest: url })
    const failing = (message: (index: number) => string) =>
      checkRuns.set(
        'acme/app@head',
        [1, 2, 3, 4, 5].map((id) => {
          annotations.set(id, [{ path: null, line: null, level: 'failure', title: null, message: message(id) }])
          return {
            id,
            name: `job ${id}`,
            status: 'completed',
            conclusion: 'failure',
            detailsUrl: null,
            output: { title: null, summary: null, annotationsCount: 1 },
          }
        }),
      )
    const sync = async () =>
      (await call<Ticket>('POST', `/tickets/${ticket.id}/pull-request/sync`)).body.pullRequest!.failingChecks

    failing((id) => `Test ${id} failed`)
    assert.deepEqual(
      (await sync()).map((check) => check.excerpt),
      ['Test 1 failed', 'Test 2 failed', 'Test 3 failed', null, null],
    )
    assert.deepEqual(annotationReads.splice(0), [1, 2, 3])

    // A billing problem fails every job: all of them are read, so auto-merge can tell (ignoreBillingFailures).
    const billing = 'The job was not started because your account is locked due to a billing issue.'
    failing(() => billing)
    pullRequestStatuses.set(url, { state: 'open', title: 'Some PR', headSha: 'other' })
    checkRuns.set('acme/app@other', checkRuns.get('acme/app@head')!)
    assert.deepEqual(
      (await sync()).map((check) => check.excerpt),
      [billing, billing, billing, billing, billing],
    )
    assert.deepEqual(annotationReads.splice(0), [1, 2, 3, 4, 5])
    // Unchanged, they aren't read again.
    await sync()
    assert.deepEqual(annotationReads.splice(0), [])
    pullRequestStatuses.clear()
    checkRuns.clear()
    annotations.clear()
  })

  test('asks for the merge conflicts in the review column to be fixed', async () => {
    const sync = async (ticket: Ticket) => call('POST', `/tickets/${ticket.id}/pull-request/sync`)
    const conflicting = await addTicket({ title: 'A', column: 'Review', pullRequest: `${PR}1` })
    const clean = await addTicket({ title: 'B', column: 'Review', pullRequest: `${PR}2` })
    const working = await addTicket({ title: 'C', column: 'In progress', pullRequest: `${PR}3` })
    for (const url of [`${PR}1`, `${PR}3`])
      pullRequestStatuses.set(url, { state: 'open', title: 'PR', conflicts: true })
    for (const ticket of [conflicting, clean, working]) await sync(ticket)

    const events: { boardId: string }[] = []
    const unsubscribe = subscribeWake((event) => events.push(event))
    const { status, body } = await call<{ tickets: Ticket[] }>('POST', `/boards/${boardId}/fix-conflicts`)
    unsubscribe()
    assert.equal(status, 200)
    assert.deepEqual(
      body.tickets.map((ticket) => ticket.title),
      ['A'],
    )
    assert.deepEqual(events, [{ boardId }])
    const comments = async (ticket: Ticket) =>
      (await call<Activity[]>('GET', `/tickets/${ticket.id}/activity`)).body.filter((a) => a.type === 'comment')
    assert.deepEqual(
      (await comments(conflicting)).map((a) => [a.actor, a.data.body]),
      [['tester', FIX_CONFLICTS_COMMENT]],
    )
    assert.equal((await comments(clean)).length, 0)
    assert.equal((await comments(working)).length, 0)

    const { body: noReview } = await call<{ id: string }>('POST', '/boards', { name: 'Plain', columns: ['Todo'] })
    assert.equal((await call('POST', `/boards/${noReview.id}/fix-conflicts`)).status, 400)
    assert.equal((await call('POST', '/boards/nope/fix-conflicts')).status, 404)
    pullRequestStatuses.clear()
  })

  test('board agent settings', async () => {
    const {
      body: { board: initial },
    } = await call<BoardDetail>('GET', `/boards/${boardId}`)
    assert.deepEqual(
      [
        initial.githubRepo,
        initial.agentEnabled,
        initial.agentName,
        initial.agentModel,
        initial.agentEffort,
        initial.agentConcurrency,
        initial.agentConflictConcurrency,
        initial.agentBacklog,
        initial.agentAllSkills,
        initial.agentDocker,
      ],
      [null, false, null, null, null, null, null, false, false, false],
    )
    assert.equal(agentWorkerName(initial), 'claude/opus/medium')

    const off = await call('PATCH', `/boards/${boardId}`, { agentEnabled: true })
    assert.equal(off.status, 400, 'the agent needs a repository')
    assert.equal((await call('PATCH', `/boards/${boardId}`, { githubRepo: 'not a repo' })).status, 400)
    assert.equal((await call('PATCH', `/boards/${boardId}`, { agentName: 'has space' })).status, 400)
    assert.equal((await call('PATCH', `/boards/${boardId}`, { agentName: 'claude/opus' })).status, 400)
    for (const agentModel of ['opus high', '/opus', 'openai//gpt-5', 'opus/', 'a'.repeat(101)]) {
      assert.equal((await call('PATCH', `/boards/${boardId}`, { agentModel })).status, 400, agentModel)
    }
    assert.equal((await call('PATCH', `/boards/${boardId}`, { agentEffort: 'extreme' })).status, 400)
    for (const agentConcurrency of [0, 1.5, AGENT_MAX_CONCURRENCY + 1, '2']) {
      assert.equal((await call('PATCH', `/boards/${boardId}`, { agentConcurrency })).status, 400)
    }
    for (const agentConflictConcurrency of [-1, 1.5, AGENT_MAX_CONCURRENCY + 1, '2']) {
      assert.equal((await call('PATCH', `/boards/${boardId}`, { agentConflictConcurrency })).status, 400)
    }
    assert.equal((await call('PATCH', `/boards/${boardId}`, { agentConflictModel: 'opus high' })).status, 400)
    assert.equal((await call('PATCH', `/boards/${boardId}`, { agentCiEffort: 'extreme' })).status, 400)
    assert.equal((await call('PATCH', `/boards/${boardId}`, { agentBacklog: 'yes' })).status, 400)
    assert.equal((await call('PATCH', `/boards/${boardId}`, { agentAllSkills: 1 })).status, 400)
    assert.equal((await call('PATCH', `/boards/${boardId}`, { agentDocker: null })).status, 400)

    const { body: on } = await call<BoardSummary>('PATCH', `/boards/${boardId}`, {
      githubRepo: 'acme/app',
      agentEnabled: true,
      agentName: 'claude-2',
      agentModel: 'claude-sonnet-5',
      agentEffort: 'xhigh',
      agentConcurrency: 3,
      agentConflictConcurrency: 0,
      agentBacklog: true,
      agentAllSkills: true,
      agentDocker: true,
    })
    assert.deepEqual(
      [
        on.githubRepo,
        on.agentEnabled,
        on.agentName,
        on.agentConcurrency,
        on.agentConflictConcurrency,
        on.agentBacklog,
        on.agentAllSkills,
        on.agentDocker,
      ],
      ['acme/app', true, 'claude-2', 3, 0, true, true, true],
    )
    assert.equal(agentWorkerName(on), 'claude-2/claude-sonnet-5/xhigh')
    const { body: boards } = await call<BoardSummary[]>('GET', '/boards')
    assert.ok(boards.some((board) => board.id === boardId && board.agentEnabled))

    // Fix runs' model and effort: null (sonnet at medium) until set, each on its own.
    assert.deepEqual(
      [on.agentConflictModel, on.agentConflictEffort, on.agentCiModel, on.agentCiEffort],
      [null, null, null, null],
    )
    const { body: fixes } = await call<BoardSummary>('PATCH', `/boards/${boardId}`, {
      agentConflictModel: 'haiku',
      agentConflictEffort: 'low',
      agentCiModel: 'claude-sonnet-5-5',
    })
    assert.deepEqual(
      [fixes.agentConflictModel, fixes.agentConflictEffort, fixes.agentCiModel, fixes.agentCiEffort],
      ['haiku', 'low', 'claude-sonnet-5-5', null],
    )
    const { body: unset } = await call<BoardSummary>('PATCH', `/boards/${boardId}`, {
      agentConflictModel: null,
      agentConflictEffort: null,
      agentCiModel: null,
    })
    assert.deepEqual([unset.agentConflictModel, unset.agentConflictEffort, unset.agentCiModel], [null, null, null])

    // Models that an Anthropic-compatible endpoint serves instead of Claude: Ollama's tags, OpenRouter's providers.
    for (const agentModel of ['qwen3-coder:30b', 'openai/gpt-5', 'claude-opus-5-5[1m]']) {
      const { body } = await call<BoardSummary>('PATCH', `/boards/${boardId}`, { agentModel })
      assert.equal(body.agentModel, agentModel)
      const ticket = await addTicket({ title: agentModel, agentModel })
      assert.equal(ticket.agentModel, agentModel)
    }
    assert.equal(agentWorkerName({ ...on, agentModel: 'openai/gpt-5' }), 'claude-2/openai/gpt-5/xhigh')

    const { body: cleared } = await call<BoardSummary>('PATCH', `/boards/${boardId}`, {
      agentEnabled: false,
      githubRepo: null,
      agentName: null,
      agentModel: null,
      agentEffort: null,
      agentConcurrency: null,
      agentConflictConcurrency: null,
      agentBacklog: false,
      agentAllSkills: false,
      agentDocker: false,
    })
    assert.deepEqual(
      [
        cleared.githubRepo,
        cleared.agentEnabled,
        cleared.agentName,
        cleared.agentModel,
        cleared.agentEffort,
        cleared.agentConcurrency,
        cleared.agentConflictConcurrency,
        cleared.agentBacklog,
        cleared.agentAllSkills,
        cleared.agentDocker,
      ],
      [null, false, null, null, null, null, null, false, false, false],
    )
  })

  test('a board has a GitHub repository or a local one, not both', async () => {
    const patch = (input: object) => call<BoardSummary>('PATCH', `/boards/${boardId}`, input)
    const repos = (board: BoardSummary) => [board.githubRepo, board.localRepoPath]

    assert.deepEqual(repos((await patch({ githubRepo: 'acme/app' })).body), ['acme/app', null])
    assert.deepEqual(repos((await patch({ localRepoPath: ' ~/Projects/App ' })).body), [null, '~/Projects/App'])
    assert.deepEqual(repos((await patch({ name: 'Renamed' })).body), [null, '~/Projects/App'], 'kept by other edits')
    assert.deepEqual(repos((await patch({ localRepoPath: '/srv/git/app' })).body), [null, '/srv/git/app'])
    assert.deepEqual(repos((await patch({ githubRepo: 'acme/app' })).body), ['acme/app', null])
    assert.deepEqual(repos((await patch({ githubRepo: null, localRepoPath: '~/app' })).body), [null, '~/app'])
    assert.deepEqual(repos((await patch({ localRepoPath: null })).body), [null, null])

    for (const localRepoPath of ['', 'relative/path', '~', '~user/app', './app', '/', '/ app', 'a'.repeat(1001)]) {
      assert.equal((await patch({ localRepoPath })).status, 400, localRepoPath)
    }
    const both = await patch({ githubRepo: 'acme/app', localRepoPath: '~/app' })
    assert.equal(both.status, 400)
    assert.deepEqual(repos((await call<BoardDetail>('GET', `/boards/${boardId}`)).body.board), [null, null])

    const { body: created } = await call<BoardSummary>('POST', '/boards', { name: 'Local', localRepoPath: '~/x' })
    assert.deepEqual(repos(created), [null, '~/x'])
  })

  test("a local repository is enough to switch the board's agent on", async () => {
    const patch = (input: object) => call<BoardSummary>('PATCH', `/boards/${boardId}`, input)
    const on = await patch({ localRepoPath: '~/Projects/App', agentEnabled: true })
    assert.equal(on.status, 200)
    assert.equal(on.body.agentEnabled, true)
    assert.equal((await patch({ localRepoPath: null })).status, 400, 'the agent still needs a repository')
    assert.equal((await patch({ githubRepo: 'acme/app' })).body.agentEnabled, true, 'switching to GitHub keeps it on')
  })

  test('comments can be posted on the pull request too', async () => {
    const ticket = await addTicket({ title: 'A' })
    const comment = (body: unknown) =>
      call<Activity & ApiErrorBody>('POST', `/tickets/${ticket.id}/comments`, body, 'alice')
    const comments = async () =>
      (await call<Activity[]>('GET', `/tickets/${ticket.id}/activity`)).body.filter((entry) => entry.type === 'comment')

    const noPullRequest = await comment({ body: 'Hi', pullRequest: true })
    assert.equal(noPullRequest.status, 400)
    assert.equal((await comments()).length, 0)

    await call('POST', `/tickets/${ticket.id}/claim`, { agent: 'a' })
    await call('POST', `/tickets/${ticket.id}/review`, { agent: 'a', pullRequest: PR })

    const both = await comment({ body: 'Please rename it', pullRequest: true })
    assert.equal(both.status, 201)
    assert.deepEqual(both.body.data, {
      body: 'Please rename it',
      pullRequestComment: `${PR}#issuecomment-${prComments.length}`,
    })
    assert.equal(prComments.at(-1), 'acme/app#42: Please rename it')

    const ticketOnly = await comment({ body: 'Just here' })
    assert.deepEqual(ticketOnly.body.data, { body: 'Just here' })
    const posted = prComments.length

    const refused = await comment({ body: 'fail', pullRequest: true })
    assert.equal(refused.status, 400)
    assert.equal(refused.body.error.code, 'github_error')

    github.auth = null
    try {
      const signedOut = await comment({ body: 'Hello', pullRequest: true })
      assert.equal(signedOut.status, 400)
      assert.equal(signedOut.body.error.code, 'github_unauthenticated')
    } finally {
      github.auth = 'env'
    }
    assert.equal(prComments.length, posted)
    assert.deepEqual(
      (await comments()).map((entry) => entry.data.body),
      ['Please rename it', 'Just here'],
    )
  })

  test('creates a GitHub repository and links it to the board', async () => {
    const create = (body: unknown) => call<BoardSummary & ApiErrorBody>('POST', `/boards/${boardId}/github-repo`, body)

    github.auth = null
    const signedOut = await create({ name: 'app' })
    assert.equal(signedOut.status, 400)
    assert.equal(signedOut.body.error.code, 'github_unauthenticated')

    github.auth = 'gh'
    try {
      assert.equal((await create({ name: 'has space' })).status, 400)
      assert.equal((await create({ name: 'app', owner: 'not/an-owner' })).status, 400)
      assert.equal((await call('POST', '/boards/missing/github-repo', { name: 'app' })).status, 404)

      const mine = await create({ name: 'app', description: 'The app' })
      assert.equal(mine.status, 201)
      assert.equal(mine.body.githubRepo, 'octocat/app')
      assert.deepEqual(github.created.at(-1), { name: 'app', description: 'The app', private: true })

      const taken = await create({ name: 'app' })
      assert.equal(taken.status, 400)
      assert.equal(taken.body.error.code, 'github_error')
      assert.match(taken.body.error.message, /already exists/)

      const org = await create({ owner: 'acme', name: 'site', private: false })
      assert.equal(org.body.githubRepo, 'acme/site')
      assert.equal(github.created.at(-1)?.private, false)
      const { body: detail } = await call<BoardDetail>('GET', `/boards/${boardId}`)
      assert.equal(detail.board.githubRepo, 'acme/site')
    } finally {
      github.auth = 'env'
    }
  })

  test('tickets can set the effort the agent works them at', async () => {
    const ticket = await addTicket({ title: 'Hard', agentEffort: 'max' })
    assert.equal(ticket.agentEffort, 'max')
    assert.equal((await addTicket({ title: 'Plain' })).agentEffort, null, 'null follows the board')
    assert.equal((await call('PATCH', `/tickets/${ticket.id}`, { agentEffort: 'extreme' })).status, 400)

    const { body: cleared } = await call<Ticket>('PATCH', `/tickets/${ticket.id}`, { agentEffort: null })
    assert.equal(cleared.agentEffort, null)
    assert.equal(cleared.version, ticket.version + 1)
    const activity = (await call<Activity[]>('GET', `/tickets/${ticket.id}/activity`)).body
    assert.ok(activity.some((entry) => entry.type === 'updated' && entry.data.fields.includes('agentEffort')))
  })

  test('tickets can set the model the agent works them with', async () => {
    const ticket = await addTicket({ title: 'Copy edit', agentModel: 'sonnet' })
    assert.equal(ticket.agentModel, 'sonnet')
    assert.equal((await addTicket({ title: 'Plain' })).agentModel, null, 'null follows the board')
    assert.equal((await call('PATCH', `/tickets/${ticket.id}`, { agentModel: 'two words' })).status, 400)

    const { body: changed } = await call<Ticket>('PATCH', `/tickets/${ticket.id}`, { agentModel: 'claude-haiku-4-5' })
    assert.equal(changed.agentModel, 'claude-haiku-4-5')
    const { body: exported } = await call<{ tickets: { title: string; agentModel: string | null }[] }>(
      'GET',
      `/boards/${boardId}/export`,
    )
    assert.equal(exported.tickets.find((entry) => entry.title === 'Copy edit')?.agentModel, 'claude-haiku-4-5')
  })

  test('tickets can choose whether the agent works them in Docker', async () => {
    const ticket = await addTicket({ title: 'Untrusted', agentDocker: true })
    assert.equal(ticket.agentDocker, true)
    assert.equal((await addTicket({ title: 'Plain' })).agentDocker, null, 'null follows the board')
    assert.equal((await call('PATCH', `/tickets/${ticket.id}`, { agentDocker: 'yes' })).status, 400)

    const { body: off } = await call<Ticket>('PATCH', `/tickets/${ticket.id}`, { agentDocker: false })
    assert.equal(off.agentDocker, false, 'false overrides a board that runs in Docker')
    const activity = (await call<Activity[]>('GET', `/tickets/${ticket.id}/activity`)).body
    assert.ok(activity.some((entry) => entry.type === 'updated' && entry.data.fields.includes('agentDocker')))
    const { body: exported } = await call<{ tickets: { title: string; agentDocker: boolean | null }[] }>(
      'GET',
      `/boards/${boardId}/export`,
    )
    assert.equal(exported.tickets.find((entry) => entry.title === 'Untrusted')?.agentDocker, false)
    const { body: cleared } = await call<Ticket>('PATCH', `/tickets/${ticket.id}`, { agentDocker: null })
    assert.equal(cleared.agentDocker, null)
  })

  test('tickets can turn on ultracode for the agent', async () => {
    const ticket = await addTicket({ title: 'Big refactor', agentUltracode: true })
    assert.equal(ticket.agentUltracode, true)
    assert.equal((await addTicket({ title: 'Typo' })).agentUltracode, false, 'off unless the ticket turns it on')
    assert.equal((await call('PATCH', `/tickets/${ticket.id}`, { agentUltracode: null })).status, 400)

    const { body: off } = await call<Ticket>('PATCH', `/tickets/${ticket.id}`, { agentUltracode: false })
    assert.equal(off.agentUltracode, false)
    const activity = (await call<Activity[]>('GET', `/tickets/${ticket.id}/activity`)).body
    assert.ok(activity.some((entry) => entry.type === 'updated' && entry.data.fields.includes('agentUltracode')))
  })

  test('review needs a configured review column', async () => {
    await call('PATCH', `/boards/${boardId}`, { reviewColumn: null })
    const ticket = await addTicket({ title: 'A' })
    const res = await call('POST', `/tickets/${ticket.id}/review`, { agent: 'a', pullRequest: PR })
    assert.equal(res.status, 400)
  })

  test('export/import keeps tickets archived, and boards don’t count them', async () => {
    const { id } = await addTicket({ title: 'Archived', column: 'Todo' })
    await addTicket({ title: 'Open', column: 'Todo' })
    await call('POST', `/tickets/${id}/archive`)
    const { body: exported } = await call<BoardExport>('GET', `/boards/${boardId}/export`)
    const { body: imported } = await call<BoardSummary>('POST', '/boards/import', exported)
    for (const board of [boardId, imported.id]) {
      const { body } = await call<BoardDetail>('GET', `/boards/${board}`)
      assert.deepEqual([body.tickets.map((ticket) => ticket.title), body.archivedCount], [['Open'], 1])
      assert.equal(body.board.ticketCount, 1)
    }
  })

  test('export/import keeps whether the board and its done tickets are archived', async () => {
    const settings = ({ archiveDoneDays, autoArchive }: BoardSummary) => [archiveDoneDays, autoArchive]
    for (const [archiveDoneDays, autoArchive] of [
      [null, false],
      [7, true],
    ] as const) {
      await call('PATCH', `/boards/${boardId}`, { archiveDoneDays, autoArchive })
      const { body: exported } = await call<BoardExport>('GET', `/boards/${boardId}/export`)
      const { body: imported } = await call<BoardSummary>('POST', '/boards/import', exported)
      assert.deepEqual(settings(imported), [archiveDoneDays, autoArchive])
    }
    // Exports from before they had these settings.
    const { body: exported } = await call<BoardExport>('GET', `/boards/${boardId}/export`)
    const { archiveDoneDays: _days, autoArchive: _auto, ...board } = exported.board
    const { body: old } = await call<BoardSummary>('POST', '/boards/import', { ...exported, board })
    assert.deepEqual(settings(old), [null, true])
  })

  test('export/import keeps the workflow and pull requests', async () => {
    const ticket = await addTicket({ title: 'A', pullRequest: PR })
    await call('POST', `/tickets/${ticket.id}/pull-request/sync`)
    const { body: exported } = await call('GET', `/boards/${boardId}/export`)
    const { body: imported } = await call<{ id: string; doneColumnId: string }>('POST', '/boards/import', exported)
    const { body: reexported } = await call('GET', `/boards/${imported.id}/export`)

    assert.deepEqual(reexported, exported)
    assert.ok(imported.doneColumnId)
  })

  test('deleting a column clears it from the workflow', async () => {
    const { body: board } = await call<BoardDetail>('GET', `/boards/${boardId}`)
    await call('DELETE', `/columns/${board.board.doneColumnId}`)
    const { body: after } = await call<BoardDetail>('GET', `/boards/${boardId}`)
    const deleted = await call('DELETE', `/boards/${boardId}`)

    assert.equal(after.board.doneColumnId, null)
    assert.equal(deleted.status, 204)
  })
})
