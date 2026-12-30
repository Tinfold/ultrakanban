import assert from 'node:assert/strict'
import { beforeEach, describe, mock, test } from 'node:test'
import {
  type Activity,
  AGENT_IDLE_MINUTES,
  type ApiErrorBody,
  type BoardDetail,
  type CompactTicket,
  type LiveRun,
  RUN_MAX_STEPS,
  RUN_MESSAGE_MAX,
  RUN_RECORDS_KEPT,
  type RunRecord,
  type Ticket,
} from '../shared/domain.ts'
import { subscribe, subscribeWake } from './events.ts'
import { addTicket, boardId, call, pullRequestStatuses, ticketsIn, useBoard } from './test-app.ts'

/** The boards `fn` wakes the agent of (`wake` events), in order. */
async function wakes(fn: () => Promise<unknown>) {
  const boards: string[] = []
  const unsubscribe = subscribeWake((event) => boards.push(event.boardId))
  try {
    await fn()
  } finally {
    unsubscribe()
  }
  return boards
}

describe('tickets', () => {
  test('creates tickets with column/tag names and sequential numbers', async () => {
    const first = await addTicket({ title: 'One', column: 'doing', tags: ['bug', 'Bug', 'ui'], priority: 'high' })
    const second = await addTicket({ title: 'Two' })
    const { body: board } = await call<BoardDetail>('GET', `/boards/${boardId}`)

    assert.equal(first.number, 1)
    assert.equal(second.number, 2)
    assert.equal(first.columnId, board.columns[1].id)
    assert.equal(second.columnId, board.columns[0].id)
    assert.deepEqual(board.tags.map((tag) => tag.name).sort(), ['bug', 'ui'])
    assert.equal(first.tagIds.length, 2)
  })

  test('moves tickets to a position and reindexes siblings', async () => {
    const a = await addTicket({ title: 'A' })
    await addTicket({ title: 'B' })
    const c = await addTicket({ title: 'C', column: 'Doing' })

    await call('POST', `/tickets/${c.id}/move`, { column: 'Todo', position: 1 })
    assert.deepEqual(
      (await ticketsIn('Todo')).map((t) => t.title),
      ['A', 'C', 'B'],
    )

    await call('POST', `/tickets/${a.id}/move`, { column: 'Todo', position: 2 })
    assert.deepEqual(
      (await ticketsIn('Todo')).map((t) => t.title),
      ['C', 'B', 'A'],
    )
  })

  test('rejects stale writes with ifVersion', async () => {
    const ticket = await addTicket({ title: 'A' })
    const ok = await call<Ticket>('PATCH', `/tickets/${ticket.id}`, { title: 'B', ifVersion: 1 })
    const stale = await call<{ error: { code: string; details: Record<string, unknown> } }>(
      'PATCH',
      `/tickets/${ticket.id}`,
      {
        title: 'C',
        ifVersion: 1,
      },
    )

    assert.equal(ok.body.version, 2)
    assert.equal(stale.status, 409)
    assert.equal(stale.body.error.code, 'version_conflict')
    assert.deepEqual(Object.keys(stale.body.error.details).sort(), ['assignee', 'columnId', 'version'])
    assert.equal(stale.body.error.details.version, 2)
  })

  test('a stale description save says what the description is now', async () => {
    const ticket = await addTicket({ title: 'A', description: 'one' })
    await call('PATCH', `/tickets/${ticket.id}`, { description: 'two', ifVersion: 1 })
    const stale = await call<{ error: { code: string; details: Record<string, unknown> } }>(
      'PATCH',
      `/tickets/${ticket.id}`,
      { description: 'three', ifVersion: 1 },
    )

    assert.equal(stale.status, 409)
    assert.equal(stale.body.error.code, 'version_conflict')
    assert.deepEqual(stale.body.error.details, {
      version: 2,
      assignee: null,
      columnId: ticket.columnId,
      description: 'two',
    })
  })

  test('validates input', async () => {
    const res = await call<{ error: { code: string } }>('POST', `/boards/${boardId}/tickets`, { priority: 'meh' })
    assert.equal(res.status, 400)
    assert.equal(res.body.error.code, 'validation_error')
  })
})

describe('checklists', () => {
  const description = [
    'Steps:',
    '- [ ] reproduce',
    '```md',
    '- [ ] not a task, just code',
    '```',
    '  * [X] fix it',
    '- [ ] add a test',
  ].join('\n')

  test('lists the checklist items of the description', async () => {
    const ticket = await addTicket({ title: 'A', description })
    const { body } = await call('GET', `/tickets/${ticket.id}/checklist`)

    assert.deepEqual(body, [
      { index: 0, text: 'reproduce', checked: false },
      { index: 1, text: 'fix it', checked: true },
      { index: 2, text: 'add a test', checked: false },
    ])
  })

  test('agents check off one item without rewriting the description', async () => {
    const ticket = await addTicket({ title: 'A', description })
    const checked = await call<Ticket>('POST', `/tickets/${ticket.id}/checklist/2`, {}, 'alpha')
    const unchecked = await call<Ticket>('POST', `/tickets/${ticket.id}/checklist/1`, { checked: false }, 'alpha')
    const again = await call<Ticket>('POST', `/tickets/${ticket.id}/checklist/1`, { checked: false }, 'alpha')
    const { body: activity } = await call<Activity[]>('GET', `/tickets/${ticket.id}/activity`)

    assert.equal(checked.body.description, description.replace('- [ ] add a test', '- [x] add a test'))
    assert.equal(unchecked.body.description, checked.body.description.replace('  * [X] fix it', '  * [ ] fix it'))
    assert.equal(again.body.version, unchecked.body.version)
    assert.deepEqual(
      activity.filter((entry) => entry.type === 'checked').map(({ actor, data }) => ({ actor, data })),
      [
        { actor: 'alpha', data: { item: 'add a test', checked: true } },
        { actor: 'alpha', data: { item: 'fix it', checked: false } },
      ],
    )
  })

  test('rejects unknown items and stale versions', async () => {
    const ticket = await addTicket({ title: 'A', description })
    const missing = await call<ApiErrorBody>('POST', `/tickets/${ticket.id}/checklist/3`, {})
    const invalid = await call<ApiErrorBody>('POST', `/tickets/${ticket.id}/checklist/first`, {})
    const stale = await call<ApiErrorBody>('POST', `/tickets/${ticket.id}/checklist/0`, { ifVersion: 9 })

    assert.equal(missing.status, 404)
    assert.equal(invalid.status, 400)
    assert.equal(stale.body.error.code, 'version_conflict')
  })
})

describe('agent claiming', () => {
  test('claim is exclusive until released', async () => {
    const ticket = await addTicket({ title: 'Work' })

    const claimed = await call<Ticket>('POST', `/tickets/${ticket.id}/claim`, { agent: 'alpha', moveTo: 'Doing' })
    const again = await call<Ticket>('POST', `/tickets/${ticket.id}/claim`, { agent: 'alpha' })
    const stolen = await call<{ error: { code: string; details: Record<string, unknown> } }>(
      'POST',
      `/tickets/${ticket.id}/claim`,
      { agent: 'beta' },
    )
    const badRelease = await call('POST', `/tickets/${ticket.id}/release`, { agent: 'beta' })
    const released = await call<Ticket>('POST', `/tickets/${ticket.id}/release`, { agent: 'alpha' })
    const reclaimed = await call<Ticket>('POST', `/tickets/${ticket.id}/claim`, { agent: 'beta' })

    assert.equal(claimed.body.assignee, 'alpha')
    assert.equal((await ticketsIn('Doing'))[0].id, ticket.id)
    assert.equal(again.status, 200)
    assert.equal(stolen.status, 409)
    assert.equal(stolen.body.error.code, 'already_claimed')
    assert.deepEqual(Object.keys(stolen.body.error.details).sort(), ['assignee', 'columnId', 'version'])
    assert.equal(stolen.body.error.details.assignee, 'alpha')
    assert.equal(badRelease.status, 409)
    assert.equal(released.body.assignee, null)
    assert.equal(reclaimed.body.assignee, 'beta')
  })

  test('claim-next picks by priority, then due date, and never double-assigns', async () => {
    await addTicket({ title: 'low', priority: 'low' })
    await addTicket({ title: 'urgent-late', priority: 'urgent', dueDate: '2030-01-02' })
    await addTicket({ title: 'urgent-soon', priority: 'urgent', dueDate: '2030-01-01' })
    await addTicket({ title: 'tagged', priority: 'medium', tags: ['backend'] })

    const claims = await Promise.all(
      ['a', 'b', 'c', 'd', 'e'].map((agent) =>
        call<Ticket>('POST', `/boards/${boardId}/tickets/claim-next`, { agent, column: 'Todo' }),
      ),
    )
    const titles = claims.filter((res) => res.status === 200).map((res) => res.body.title)

    assert.deepEqual(titles, ['urgent-soon', 'urgent-late', 'tagged', 'low'])
    assert.equal(claims[4].status, 404)
  })

  test('claim-next takes equally important tickets in board order', async () => {
    await addTicket({ title: 'first', priority: 'high' })
    await addTicket({ title: 'second', priority: 'high' })
    const third = await addTicket({ title: 'third', priority: 'high' })
    await call('POST', `/tickets/${third.id}/move`, { column: 'Todo', position: 0 })

    const titles = []
    for (const agent of ['a', 'b', 'c']) {
      titles.push(
        (await call<Ticket>('POST', `/boards/${boardId}/tickets/claim-next`, { agent, column: 'Todo' })).body.title,
      )
    }

    assert.deepEqual(titles, ['third', 'first', 'second'])
  })

  test('claim-next filters by tag', async () => {
    await addTicket({ title: 'frontend', priority: 'urgent', tags: ['frontend'] })
    await addTicket({ title: 'backend', tags: ['backend'] })

    const res = await call<Ticket>('POST', `/boards/${boardId}/tickets/claim-next`, {
      agent: 'a',
      column: 'Todo',
      tags: ['backend'],
    })
    assert.equal(res.body.title, 'backend')
  })

  test('claim-next skips blocked tickets', async () => {
    const blocker = await addTicket({ title: 'blocker', column: 'Doing' })
    await addTicket({ title: 'tagged', priority: 'urgent', tags: ['Blocked'] })
    await addTicket({ title: 'waiting', priority: 'high', description: `Depends on #99 and #${blocker.number}.` })
    await addTicket({ title: 'fenced', priority: 'medium', description: '```\nblocked by #1\n```' })
    await addTicket({ title: 'free', priority: 'low' })

    const claim = () => call<Ticket>('POST', `/boards/${boardId}/tickets/claim-next`, { agent: 'a', column: 'Todo' })
    assert.equal((await claim()).body.title, 'fenced')
    assert.equal((await claim()).body.title, 'free')
    assert.equal((await claim()).status, 404)

    await call('POST', `/tickets/${blocker.id}/move`, { column: 'Done' })
    assert.equal((await claim()).body.title, 'waiting')
  })

  test('claiming a specific ticket refuses blocked ones', async () => {
    const blocker = await addTicket({ title: 'blocker', column: 'Doing' })
    const tagged = await addTicket({ title: 'tagged', tags: ['blocked'] })
    const waiting = await addTicket({ title: 'waiting', description: `Blocked by #${blocker.number}` })
    const parent = await addTicket({ title: 'parent' })
    await call('POST', `/tickets/${parent.id}/children`, { title: 'child', column: 'Todo' })

    const claim = (id: string, agent = 'a') => call<Ticket & ApiErrorBody>('POST', `/tickets/${id}/claim`, { agent })
    for (const ticket of [tagged, waiting, parent]) {
      const refused = await claim(ticket.id)
      assert.equal(refused.status, 409)
      assert.equal(refused.body.error.code, 'blocked')
      assert.equal((await call<Ticket>('GET', `/tickets/${ticket.id}`)).body.assignee, null)
    }

    await call('POST', `/tickets/${blocker.id}/move`, { column: 'Done' })
    assert.equal((await claim(waiting.id)).status, 200)

    // A ticket an agent already holds stays claimable by it, even once it is blocked.
    await call('PATCH', `/tickets/${waiting.id}`, { tags: ['blocked'] })
    assert.equal((await claim(waiting.id)).status, 200)
    assert.equal((await claim(waiting.id, 'b')).body.error.code, 'already_claimed')
  })

  test('records activity', async () => {
    const ticket = await addTicket({ title: 'A' })
    await call('POST', `/tickets/${ticket.id}/claim`, { agent: 'alpha', moveTo: 'Done' })
    await call('POST', `/tickets/${ticket.id}/comments`, { body: 'Finished' }, 'alpha')
    const { body } = await call<{ type: string }[]>('GET', `/tickets/${ticket.id}/activity`)

    assert.deepEqual(
      body.map((entry) => entry.type),
      ['created', 'claimed', 'moved', 'comment'],
    )
  })
})

describe('lean responses', () => {
  test('lists compact tickets, without their description, on the board and the tickets list', async () => {
    const ticket = await addTicket({ title: 'A', description: 'Long text', tags: ['bug'] })
    const { body: board } = await call<BoardDetail>('GET', `/boards/${boardId}?compact=1`)
    const { body: list } = await call<Record<string, unknown>[]>('GET', `/boards/${boardId}/tickets?compact=true`)

    for (const compact of [board.tickets[0], list[0]] as Record<string, unknown>[]) {
      assert.equal(compact.id, ticket.id)
      assert.equal(compact.title, 'A')
      assert.deepEqual(compact.tagIds, ticket.tagIds)
      assert.equal(compact.version, ticket.version)
      for (const left of ['description', 'usage', 'run', 'boardId']) assert.equal(left in compact, false, left)
    }
    assert.equal(board.columns.length > 0, true)
    assert.equal((await call<Ticket[]>('GET', `/boards/${boardId}/tickets`)).body[0].description, 'Long text')
  })

  test('keeps every field of a ticket the agent loop reads in the compact board', async () => {
    // What scripts/agent-loop reads of each ticket on the board it fetches once per round with ?compact=true
    // (handle_feedback and backlog_on in tickets.sh). Add to it when the loop reads more.
    const read = [
      'id',
      'number',
      'columnId',
      'assignee',
      'version',
      'approval',
      'agentModel',
      'agentEffort',
      'pullRequest.url',
      'pullRequest.repo',
      'pullRequest.number',
      'pullRequest.conflicts',
    ]
    const url = 'https://github.com/acme/app/pull/7'
    const agent = 'claude/sonnet/high'
    await call('PATCH', `/boards/${boardId}`, { approvalSize: 'M' })
    pullRequestStatuses.set(url, { state: 'open', title: 'Some PR', conflicts: true })
    const created = await addTicket({ title: 'A', agentModel: 'sonnet', agentEffort: 'high', pullRequest: url })
    await call('POST', `/tickets/${created.id}/pull-request/sync`)
    pullRequestStatuses.clear()
    await call('POST', `/tickets/${created.id}/claim`, { agent, moveTo: 'Doing' }, agent)
    await call('POST', `/tickets/${created.id}/plan`, { agent, estimate: 'L', plan: 'Do it' }, agent)
    const { body: ticket } = await call<Ticket>('GET', `/tickets/${created.id}`)
    const { body: board } = await call<BoardDetail>('GET', `/boards/${boardId}?compact=1`)
    const [compact] = board.tickets as unknown as CompactTicket[]
    const at = (value: unknown, path: string) =>
      path.split('.').reduce((object, key) => (object as Record<string, unknown> | null)?.[key], value)

    for (const path of read) {
      assert.ok(at(ticket, path) != null, `the ticket has no ${path} to check`)
      assert.deepEqual(at(compact, path), at(ticket, path), path)
    }
  })

  test('filters the tickets list by column and assignee', async () => {
    const mine = await addTicket({ title: 'mine' })
    await addTicket({ title: 'theirs' })
    await addTicket({ title: 'doing', column: 'Doing' })
    await call('POST', `/tickets/${mine.id}/claim`, { agent: 'alpha' })
    const titles = async (query: string) =>
      (await call<Ticket[]>('GET', `/boards/${boardId}/tickets?${query}`)).body.map((t) => t.title)

    assert.deepEqual(await titles('column=Todo'), ['mine', 'theirs'])
    assert.deepEqual(await titles('assignee=alpha'), ['mine'])
    assert.deepEqual(await titles('column=Doing&assignee=alpha'), [])
  })

  test('lists only activity after an id, and of the given types', async () => {
    const ticket = await addTicket({ title: 'A' })
    await call('POST', `/tickets/${ticket.id}/comments`, { body: 'one' })
    await call('POST', `/tickets/${ticket.id}/claim`, { agent: 'alpha' })
    await call('POST', `/tickets/${ticket.id}/comments`, { body: 'two' })
    const activity = async (query: string) =>
      (await call<Activity[]>('GET', `/tickets/${ticket.id}/activity?${query}`)).body
    const all = await activity('')

    assert.deepEqual(
      (await activity('type=comment')).map((entry) => entry.data),
      [{ body: 'one' }, { body: 'two' }],
    )
    assert.deepEqual(
      (await activity(`afterId=${all[1].id}`)).map((entry) => entry.type),
      ['claimed', 'comment'],
    )
    assert.deepEqual(
      (await activity(`afterId=${all[1].id}&type=comment&type=claimed`)).map((entry) => entry.type),
      ['claimed', 'comment'],
    )
    assert.deepEqual(await activity(`afterId=${all.at(-1)!.id}`), [])
    assert.equal((await call('GET', `/tickets/${ticket.id}/activity?type=nope`)).status, 400)
  })
})

describe('idle tickets', () => {
  /** Runs `fn` with the clock moved forward by the given minutes. */
  async function later<T>(minutes: number, fn: () => Promise<T>) {
    mock.timers.enable({ apis: ['Date'], now: Date.now() + minutes * 60_000 })
    try {
      return await fn()
    } finally {
      mock.timers.reset()
    }
  }

  const doingColumn = async () =>
    (await call<BoardDetail>('GET', `/boards/${boardId}`)).body.columns.find((column) => column.name === 'Doing')!

  test('lists tickets without a recent heartbeat or activity, and moves them back unassigned', async () => {
    const idle = await addTicket({ title: 'Idle' })
    const running = await addTicket({ title: 'Running' })
    const discussed = await addTicket({ title: 'Discussed' })
    for (const ticket of [idle, running, discussed]) {
      await call('POST', `/tickets/${ticket.id}/claim`, { agent: 'alpha', moveTo: 'Doing' })
    }
    const column = await doingColumn()

    const fresh = await call<Ticket[]>('GET', `/columns/${column.id}/idle-tickets`)
    assert.deepEqual(fresh.body, [])

    const minutes = AGENT_IDLE_MINUTES + 1
    const released = await later(minutes, async () => {
      assert.equal((await call('POST', `/tickets/${running.id}/heartbeat`, undefined, 'alpha')).status, 200)
      await call('POST', `/tickets/${discussed.id}/comments`, { body: 'Still on it' }, 'alpha')
      const listed = await call<Ticket[]>('GET', `/columns/${column.id}/idle-tickets`)
      assert.deepEqual(
        listed.body.map((ticket) => ticket.title),
        ['Idle'],
      )
      return call<Ticket[]>('POST', `/columns/${column.id}/release-idle`, { moveTo: 'Todo' })
    })

    assert.equal(released.status, 200)
    assert.deepEqual(
      released.body.map((ticket) => [ticket.title, ticket.assignee]),
      [['Idle', null]],
    )
    assert.deepEqual(
      (await ticketsIn('Todo')).map((ticket) => ticket.title),
      ['Idle'],
    )
    const { body: activity } = await call<Activity[]>('GET', `/tickets/${idle.id}/activity`)
    assert.deepEqual(
      activity.slice(-2).map((entry) => entry.type),
      ['released', 'moved'],
    )
  })

  test('releasing into the done column skips tickets that cannot enter it instead of failing the batch', async () => {
    await call('PATCH', `/boards/${boardId}`, { doneColumn: 'Done' })
    const stuck = await addTicket({ title: 'Stuck' })
    const asked = await addTicket({ title: 'Asked', tags: ['question'] })
    for (const ticket of [stuck, asked]) {
      await call('POST', `/tickets/${ticket.id}/claim`, { agent: 'alpha', moveTo: 'Doing' })
    }
    const column = await doingColumn()

    const released = await later(AGENT_IDLE_MINUTES + 1, () =>
      call<Ticket[]>('POST', `/columns/${column.id}/release-idle`, { moveTo: 'Done' }),
    )

    assert.equal(released.status, 200)
    assert.deepEqual(
      released.body.map((ticket) => ticket.title),
      ['Asked'],
    )
    assert.deepEqual(
      (await ticketsIn('Doing')).map((ticket) => [ticket.title, ticket.assignee]),
      [['Stuck', 'alpha']],
    )
  })

  test('a heartbeat is not a change to the ticket', async () => {
    const ticket = await addTicket({ title: 'A' })
    await call('POST', `/tickets/${ticket.id}/heartbeat`)
    const { body } = await call<Ticket>('GET', `/tickets/${ticket.id}`)

    assert.equal(body.version, ticket.version)
    assert.equal((await call('POST', '/tickets/missing/heartbeat')).status, 404)
  })

  test('shows the run working a ticket, from its first heartbeat until it ends', async () => {
    const ticket = await addTicket({ title: 'A' })
    const run = async () => (await call<Ticket>('GET', `/tickets/${ticket.id}`)).body.run
    const events: string[] = []
    const unsubscribe = subscribe((event) => events.push(event.boardId))
    assert.equal(ticket.run, null)

    await call('POST', `/tickets/${ticket.id}/heartbeat`, { step: 'Working the ticket' })
    const started = await run()
    assert.equal(started?.step, 'Working the ticket')
    assert.equal(started?.seenAt, started?.startedAt)

    const later1 = await later(1, async () => {
      // Without a step, a heartbeat keeps the run's step, and nothing changes that boards need to show.
      assert.equal((await call('POST', `/tickets/${ticket.id}/heartbeat`)).status, 200)
      return run()
    })
    assert.equal(later1?.startedAt, started?.startedAt)
    assert.equal(later1?.step, 'Working the ticket')
    assert.ok(later1!.seenAt > started!.seenAt)
    assert.equal(events.length, 1)

    await call('POST', `/tickets/${ticket.id}/heartbeat`, { step: 'Fixing CI' })
    assert.equal((await run())?.step, 'Fixing CI')
    assert.equal((await run())?.tokens, null)
    assert.equal(events.length, 2)

    // The tokens a run has used so far change what boards show, and a heartbeat without them keeps them.
    await call('POST', `/tickets/${ticket.id}/heartbeat`, { tokens: 120_000 })
    await call('POST', `/tickets/${ticket.id}/heartbeat`, { step: 'Fixing CI' })
    assert.deepEqual(await run().then((current) => [current?.step, current?.tokens]), ['Fixing CI', 120_000])
    assert.equal(events.length, 3)

    assert.equal((await call('DELETE', `/tickets/${ticket.id}/heartbeat`)).status, 204)
    assert.equal(await run(), null)
    assert.equal(events.length, 4)
    unsubscribe()
    assert.equal((await call('DELETE', '/tickets/missing/heartbeat')).status, 404)
    assert.equal((await call('POST', `/tickets/${ticket.id}/heartbeat`, { step: 'x'.repeat(201) })).status, 400)
  })

  test('a run without a heartbeat for a while is over, and the next heartbeat starts a new one', async () => {
    const ticket = await addTicket({ title: 'A' })
    await call('POST', `/tickets/${ticket.id}/heartbeat`, { step: 'Working the ticket' })
    const started = (await call<Ticket>('GET', `/tickets/${ticket.id}`)).body.run!

    const minutes = AGENT_IDLE_MINUTES + 1
    const [stale, restarted] = await later(minutes, async () => {
      const stale = (await call<Ticket>('GET', `/tickets/${ticket.id}`)).body.run
      await call('POST', `/tickets/${ticket.id}/heartbeat`)
      return [stale, (await call<Ticket>('GET', `/tickets/${ticket.id}`)).body.run]
    })
    assert.equal(stale, null)
    assert.ok(restarted!.startedAt > started.startedAt)
    assert.equal(restarted!.step, null)
  })

  test('shows the tool calls of the run working a ticket so far, until it ends', async () => {
    const ticket = await addTicket({ title: 'A' })
    const live = async () => (await call<LiveRun | null>('GET', `/tickets/${ticket.id}/run`)).body
    const events: string[] = []
    const unsubscribe = subscribe((event) => events.push(event.boardId))
    assert.equal(await live(), null)

    await call('POST', `/tickets/${ticket.id}/heartbeat`, { step: 'Working the ticket' })
    assert.deepEqual(await live().then((run) => [run?.step, run?.steps, run?.omittedSteps]), [
      'Working the ticket',
      [],
      null,
    ])

    const steps = [{ tool: 'Bash', summary: 'npm test', error: true }, { tool: 'Read' }]
    await call('POST', `/tickets/${ticket.id}/heartbeat`, { step: 'Read: a.ts', steps })
    assert.deepEqual((await live())?.steps, [steps[0], { tool: 'Read', summary: '', error: false }])
    assert.equal(events.length, 2)

    // A heartbeat without them keeps them, and the same ones again change nothing boards need to show.
    await call('POST', `/tickets/${ticket.id}/heartbeat`, { tokens: 10 })
    await call('POST', `/tickets/${ticket.id}/heartbeat`, { steps })
    assert.equal((await live())?.steps.length, 2)
    assert.equal(events.length, 3)

    // A long run sends its first and last ones, as in its record.
    const omittedSteps = { after: 1, count: 40 }
    await call('POST', `/tickets/${ticket.id}/heartbeat`, { steps, omittedSteps })
    assert.deepEqual((await live())?.omittedSteps, omittedSteps)
    assert.equal(events.length, 4)
    unsubscribe()
    const tooFew = { steps: [], omittedSteps }
    assert.equal((await call('POST', `/tickets/${ticket.id}/heartbeat`, tooFew)).status, 400)
    const tooMany = { steps: Array.from({ length: RUN_MAX_STEPS + 1 }, () => ({ tool: 'Bash' })) }
    assert.equal((await call('POST', `/tickets/${ticket.id}/heartbeat`, tooMany)).status, 400)

    // Ended, the run's tool calls go with it, and the next run starts without them.
    await call('DELETE', `/tickets/${ticket.id}/heartbeat`)
    assert.equal(await live(), null)
    await call('POST', `/tickets/${ticket.id}/heartbeat`)
    assert.deepEqual((await live())?.steps, [])
    assert.equal((await call('GET', '/tickets/missing/run')).status, 404)
  })

  test('records who asked a run to stop, and wakes the agent up, until the run ends', async () => {
    const ticket = await addTicket({ title: 'A' })
    const stop = (actor = 'person') =>
      call<Ticket & ApiErrorBody>('POST', `/tickets/${ticket.id}/stop`, undefined, actor)
    const get = async () => (await call<Ticket>('GET', `/tickets/${ticket.id}`)).body
    const activity = async () => (await call<Activity[]>('GET', `/tickets/${ticket.id}/activity`)).body

    const idle = await stop()
    assert.equal(idle.status, 409)
    assert.equal(idle.body.error.code, 'no_run')

    await call('POST', `/tickets/${ticket.id}/heartbeat`, { step: 'Working the ticket' }, 'alpha')
    assert.equal((await get()).run?.stopRequested, null)
    let stopped: Awaited<ReturnType<typeof stop>> | undefined
    assert.deepEqual(await wakes(async () => void (stopped = await stop())), [boardId])
    assert.equal(stopped?.status, 200)
    assert.equal(stopped?.body.run?.stopRequested?.by, 'person')
    assert.ok(stopped?.body.run?.stopRequested?.at)
    // Not a change to the ticket itself, but its activity says who stopped the run, and what the run was doing.
    assert.equal(stopped?.body.version, ticket.version)
    const entry = (await activity()).at(-1)!
    assert.deepEqual([entry.type, entry.actor, entry.data], ['stopped', 'person', { step: 'Working the ticket' }])

    // Asking again before the run stops changes nothing.
    const again = await stop('someone else')
    assert.equal(again.body.run?.stopRequested?.by, 'person')
    assert.equal((await activity()).filter((item) => item.type === 'stopped').length, 1)

    // The run's heartbeats keep the request; its end clears it, and the next run starts without one.
    const beat = await call<{ stopRequested: { at: string; by: string } | null }>(
      'POST',
      `/tickets/${ticket.id}/heartbeat`,
      undefined,
      'alpha',
    )
    assert.equal(beat.body.stopRequested?.by, 'person')
    assert.equal((await get()).run?.stopRequested?.by, 'person')
    await call('DELETE', `/tickets/${ticket.id}/heartbeat`, undefined, 'alpha')
    assert.equal((await get()).run, null)
    const fresh = await call<{ stopRequested: null }>('POST', `/tickets/${ticket.id}/heartbeat`, undefined, 'alpha')
    assert.equal(fresh.body.stopRequested, null)
    assert.equal((await get()).run?.stopRequested, null)

    assert.equal((await call('POST', '/tickets/missing/stop')).status, 404)
  })

  test('a run that went quiet takes its stop request with it', async () => {
    const ticket = await addTicket({ title: 'A' })
    await call('POST', `/tickets/${ticket.id}/heartbeat`, undefined, 'alpha')
    // A body is ignored.
    assert.equal((await call('POST', `/tickets/${ticket.id}/stop`, {}, 'person')).status, 200)

    const minutes = AGENT_IDLE_MINUTES + 1
    const [quiet, next] = await later(minutes, async () => {
      const quiet = await call<ApiErrorBody>('POST', `/tickets/${ticket.id}/stop`, undefined, 'person')
      await call('POST', `/tickets/${ticket.id}/heartbeat`, undefined, 'alpha')
      return [quiet, (await call<Ticket>('GET', `/tickets/${ticket.id}`)).body.run] as const
    })
    assert.equal(quiet.status, 409)
    assert.equal(next?.stopRequested, null)
  })

  test('refuses to move idle tickets into their own column', async () => {
    const column = await doingColumn()
    const res = await call('POST', `/columns/${column.id}/release-idle`, { moveTo: 'Doing' })
    assert.equal(res.status, 400)
  })
})

describe('waking the agent up', () => {
  const AGENT = 'claude/opus/high'

  beforeEach(async () => {
    const { body } = await call<{ id: string }>('POST', '/boards', {
      name: 'Agent',
      columns: ['Todo', 'In progress', 'Review', 'Done'],
      reviewColumn: 'Review',
      doneColumn: 'Done',
      approvalSize: 'M',
    })
    useBoard(body.id)
  })

  /** A Todo ticket the agent claims into In progress, which doesn't wake it up: it did that itself. */
  async function claimed() {
    const ticket = await addTicket({ title: 'Work', column: 'Todo' })
    let claim: Ticket | undefined
    const woken = await wakes(async () => {
      const body = { agent: AGENT, moveTo: 'In progress' }
      claim = (await call<Ticket>('POST', `/tickets/${ticket.id}/claim`, body, AGENT)).body
    })
    assert.deepEqual(woken, [])
    return claim!
  }
  const comment = (ticketId: string, actor: string) =>
    call('POST', `/tickets/${ticketId}/comments`, { body: 'Use the other API' }, actor)
  const move = (ticket: Ticket, column: string, actor: string) =>
    call('POST', `/tickets/${ticket.id}/move`, { column }, actor)

  test("someone's comment on a ticket the agent holds wakes it up; the agent's own comments don't", async () => {
    const ticket = await claimed()
    assert.deepEqual(await wakes(() => comment(ticket.id, 'person')), [boardId])
    // The agent's comments, its loop's notes and its other workers' are its own, as the agent loop tells them apart.
    for (const actor of [AGENT, 'claude', 'claude-loop', 'claude/sonnet/low']) {
      assert.deepEqual(await wakes(() => comment(ticket.id, actor)), [], actor)
    }
    // Another agent's comment is feedback like a person's.
    assert.deepEqual(await wakes(() => comment(ticket.id, 'codex/gpt/high')), [boardId])
    // No agent waits for comments on a ticket nobody holds.
    const free = await addTicket({ title: 'Free' })
    assert.deepEqual(await wakes(() => comment(free.id, 'person')), [])
  })

  test('approving the plan and moving the ticket back into In progress wake the agent up', async () => {
    const ticket = await claimed()
    await call('POST', `/tickets/${ticket.id}/plan`, { agent: AGENT, estimate: 'L', plan: 'A big change' }, AGENT)
    assert.deepEqual(await wakes(() => call('POST', `/tickets/${ticket.id}/approve`, undefined, 'person')), [boardId])

    // Moves into other columns aren't feedback, and neither are the agent's own.
    assert.deepEqual(await wakes(() => move(ticket, 'Review', AGENT)), [])
    assert.deepEqual(await wakes(() => move(ticket, 'In progress', AGENT)), [])
    assert.deepEqual(await wakes(() => move(ticket, 'Review', 'person')), [])
    assert.deepEqual(await wakes(() => move(ticket, 'In progress', 'person')), [boardId])

    // Moving several tickets back at once wakes it up once.
    const other = await claimed()
    const bulk = { tickets: [ticket.id, other.id], moveTo: 'Review' }
    assert.deepEqual(await wakes(() => call('POST', `/boards/${boardId}/tickets/bulk`, bulk, 'person')), [])
    assert.deepEqual(
      await wakes(() => call('POST', `/boards/${boardId}/tickets/bulk`, { ...bulk, moveTo: 'in progress' }, 'person')),
      [boardId],
    )
  })

  test('a ticket there for the agent to claim wakes it up: unassigned, in Todo or a backlog it works', async () => {
    const { body } = await call<{ id: string }>('POST', '/boards', {
      name: 'Claimable',
      columns: ['Backlog', 'Todo', 'In progress', 'Review', 'Done'],
    })
    useBoard(body.id)
    assert.deepEqual(await wakes(() => addTicket({ title: 'New', column: 'Todo' })), [boardId])
    // Someone else's ticket isn't the agent's to claim.
    assert.deepEqual(await wakes(() => addTicket({ title: 'Taken', column: 'Todo', assignee: 'person' })), [])
    // The backlog only on a board whose agent works it.
    const idea = await addTicket({ title: 'Idea', column: 'Backlog' })
    assert.deepEqual(await wakes(() => addTicket({ title: 'Later', column: 'Backlog' })), [])
    assert.deepEqual(await wakes(() => move(idea, 'Todo', 'person')), [boardId])
    await call('PATCH', `/boards/${boardId}`, { agentBacklog: true })
    assert.deepEqual(await wakes(() => addTicket({ title: 'Later', column: 'backlog' })), [boardId])
    assert.deepEqual(await wakes(() => move(idea, 'Backlog', 'person')), [boardId])
    // Nor any other column.
    assert.deepEqual(await wakes(() => move(idea, 'Review', 'person')), [])
  })

  test('unassigning a ticket where the agent claims from wakes it up', async () => {
    const release = (ticket: Ticket, moveTo?: string) =>
      call('POST', `/tickets/${ticket.id}/release`, { agent: 'person', moveTo })
    const held = await addTicket({ title: 'Held', column: 'Todo', assignee: 'person' })
    assert.deepEqual(await wakes(() => release(held)), [boardId])
    await call('PATCH', `/tickets/${held.id}`, { assignee: 'person' })
    assert.deepEqual(await wakes(() => call('PATCH', `/tickets/${held.id}`, { assignee: null })), [boardId])
    const busy = await addTicket({ title: 'Busy', column: 'Review', assignee: 'person' })
    assert.deepEqual(await wakes(() => release(busy, 'Todo')), [boardId])
    const kept = await addTicket({ title: 'Kept', column: 'Review', assignee: 'person' })
    assert.deepEqual(await wakes(() => release(kept)), [])
  })

  test("a ticket created assigned isn't the agent's to claim until it is unassigned", async () => {
    // How the create dialog files a ticket with attachments, so the agent doesn't start before they are uploaded.
    const { body } = await call<{ id: string }>('POST', '/boards', {
      name: 'Attaching',
      columns: ['Backlog', 'Todo', 'In progress', 'Review', 'Done'],
    })
    useBoard(body.id)
    const claim = () =>
      call<Ticket>('POST', `/boards/${boardId}/tickets/claim-next`, { agent: AGENT, column: 'Todo' }, AGENT)
    let ticket!: Ticket
    const woken = await wakes(async () => {
      ticket = await addTicket({ title: 'Bug', column: 'Todo', assignee: 'person' })
    })
    assert.deepEqual(woken, [])
    assert.equal((await claim()).status, 404)
    const unassign = () => call('PATCH', `/tickets/${ticket.id}`, { assignee: null }, 'person')
    assert.deepEqual(await wakes(unassign), [boardId])
    assert.equal((await claim()).body.id, ticket.id)
  })

  test('a change that fails wakes nobody up', async () => {
    const ticket = await claimed()
    await move(ticket, 'Review', 'person')
    const stale = { column: 'In progress', ifVersion: ticket.version }
    const response = await wakes(async () => {
      assert.equal((await call('POST', `/tickets/${ticket.id}/move`, stale, 'person')).status, 409)
    })
    assert.deepEqual(response, [])
  })
})

describe('boards', () => {
  test('deleting a column can move its tickets elsewhere', async () => {
    await addTicket({ title: 'A', column: 'Doing' })
    const { body: board } = await call<BoardDetail>('GET', `/boards/${boardId}`)

    const res = await call('DELETE', `/columns/${board.columns[1].id}?moveTicketsTo=Done`)
    const { body: after } = await call<BoardDetail>('GET', `/boards/${boardId}`)

    assert.equal(res.status, 204)
    assert.deepEqual(
      after.columns.map((column) => [column.name, column.position]),
      [
        ['Todo', 0],
        ['Done', 1],
      ],
    )
    assert.equal(after.tickets[0].columnId, after.columns[1].id)
  })

  test('deleting a column with tickets needs moveTicketsTo or deleteTickets', async () => {
    await addTicket({ title: 'A', column: 'Doing' })
    const { body: board } = await call<BoardDetail>('GET', `/boards/${boardId}`)
    const id = board.columns[1].id

    const refused = await call('DELETE', `/columns/${id}`)
    assert.equal(refused.status, 409)
    const deleted = await call('DELETE', `/columns/${id}?deleteTickets=true`)
    const { body: after } = await call<BoardDetail>('GET', `/boards/${boardId}`)

    assert.equal(deleted.status, 204)
    assert.equal(after.tickets.length, 0)
  })

  test('export/import round-trips a board', async () => {
    const ticket = await addTicket({
      title: 'A',
      column: 'Done',
      tags: ['x'],
      priority: 'high',
      agentEffort: 'low',
      noAutoMerge: true,
      agentUltracode: true,
    })
    await call('POST', `/tickets/${ticket.id}/comments`, { body: 'hello' })
    const { body: exported } = await call<{ tickets: { noAutoMerge: boolean; agentUltracode: boolean }[] }>(
      'GET',
      `/boards/${boardId}/export`,
    )
    assert.equal(exported.tickets[0].noAutoMerge, true)
    assert.equal(exported.tickets[0].agentUltracode, true)

    const { body: imported } = await call<{ id: string }>('POST', '/boards/import', exported)
    const { body: reexported } = await call('GET', `/boards/${imported.id}/export`)

    assert.deepEqual(reexported, exported)
  })

  test('publishes change events only after commit', async () => {
    const events: string[] = []
    const unsubscribe = subscribe((event) => events.push(event.boardId))
    await addTicket({ title: 'A' })
    await call('POST', `/boards/${boardId}/tickets`, { title: 'B', column: 'missing' })
    unsubscribe()

    assert.deepEqual(events, [boardId])
  })
})

describe('ticket search', () => {
  test('matches the search text literally, not as LIKE wildcards', async () => {
    await addTicket({ title: 'Half of it is done 50% now' })
    await addTicket({ title: 'Five hundred' })
    await addTicket({ title: 'Snake_case name' })
    await addTicket({ title: 'Snakexcase name' })
    await addTicket({ title: 'Back\\slash' })
    await addTicket({ title: 'Backxslash' })

    const titles = async (q: string) =>
      (await call<Ticket[]>('GET', `/boards/${boardId}/tickets?q=${encodeURIComponent(q)}`)).body.map((t) => t.title)

    assert.deepEqual(await titles('50%'), ['Half of it is done 50% now'])
    assert.deepEqual(await titles('snake_case'), ['Snake_case name'])
    assert.deepEqual(await titles('Back\\slash'), ['Back\\slash'])
  })
})

describe('archiving done tickets', () => {
  const DAY_MS = 24 * 60 * 60 * 1000

  /** Runs `fn` with the clock moved forward by the given days. */
  async function later<T>(days: number, fn: () => Promise<T>) {
    mock.timers.enable({ apis: ['Date'], now: Date.now() + days * DAY_MS })
    try {
      return await fn()
    } finally {
      mock.timers.reset()
    }
  }

  const titles = (tickets: Ticket[]) => tickets.map((ticket) => ticket.title).sort()

  async function setUp() {
    await call('PATCH', `/boards/${boardId}`, { doneColumn: 'Done', archiveDoneDays: 7 })
    const done = await addTicket({ title: 'Done', column: 'Doing' })
    await call('POST', `/tickets/${done.id}/move`, { column: 'Done', force: true })
    await addTicket({ title: 'Doing', column: 'Doing' })
    return done
  }

  test('leaves tickets done for longer than the board setting out of the board', async () => {
    await setUp()

    const board = await later(8, () => call<BoardDetail>('GET', `/boards/${boardId}`))
    assert.equal(board.body.board.archiveDoneDays, 7)
    assert.deepEqual(titles(board.body.tickets), ['Doing'])
    assert.equal(board.body.archivedCount, 1)

    const all = await later(8, () => call<BoardDetail>('GET', `/boards/${boardId}?archived=true`))
    assert.deepEqual(all.body.tickets.map((ticket) => [ticket.title, ticket.archived]).sort(), [
      ['Doing', false],
      ['Done', true],
    ])
    assert.equal(all.body.archivedCount, 0)

    const recent = await later(6, () => call<BoardDetail>('GET', `/boards/${boardId}`))
    assert.deepEqual(titles(recent.body.tickets), ['Doing', 'Done'])
  })

  test('keeps archived tickets in the ticket list and search', async () => {
    const done = await setUp()

    const search = await later(8, () => call<Ticket[]>('GET', `/boards/${boardId}/tickets?q=done`))
    assert.deepEqual(titles(search.body), ['Done'])
    assert.equal(search.body[0].archived, true)
    assert.equal((await later(8, () => call<Ticket>('GET', `/tickets/${done.id}`))).body.archived, true)
  })

  test('archives after 31 days on a new board, and never with null', async () => {
    const { body: created } = await call<BoardDetail['board']>('POST', '/boards', { name: 'New' })
    assert.equal(created.archiveDoneDays, 31)

    await call('PATCH', `/boards/${boardId}`, { doneColumn: 'Done' })
    const done = await addTicket({ title: 'Done', column: 'Doing' })
    await call('POST', `/tickets/${done.id}/move`, { column: 'Done', force: true })
    const archivedAfter = async (days: number) =>
      (await later(days, () => call<Ticket>('GET', `/tickets/${done.id}`))).body.archived
    assert.equal(await archivedAfter(30), false)
    assert.equal(await archivedAfter(32), true)

    const updated = await call<BoardDetail['board']>('PATCH', `/boards/${boardId}`, { archiveDoneDays: null })
    assert.equal(updated.body.archiveDoneDays, null)
    assert.equal(await archivedAfter(32), false)
    const never = await call<BoardDetail['board']>('POST', '/boards', { name: 'Never', archiveDoneDays: null })
    assert.equal(never.body.archiveDoneDays, null)
  })

  test('counts from when the ticket entered the done column, and never archives without the setting', async () => {
    const old = await addTicket({ title: 'Old', column: 'Doing' })
    await later(30, async () => {
      await call('PATCH', `/boards/${boardId}`, { doneColumn: 'Done', archiveDoneDays: 7 })
      const moved = await call<Ticket>('POST', `/tickets/${old.id}/move`, { column: 'Done', force: true })
      assert.equal(moved.body.archived, false)
    })
    assert.equal((await later(36, () => call<Ticket>('GET', `/tickets/${old.id}`))).body.archived, false)
    assert.equal((await later(38, () => call<Ticket>('GET', `/tickets/${old.id}`))).body.archived, true)

    await call('PATCH', `/boards/${boardId}`, { archiveDoneDays: null })
    assert.equal((await later(38, () => call<Ticket>('GET', `/tickets/${old.id}`))).body.archived, false)
  })

  test('archives all the tickets of a column until they move to another column', async () => {
    const doing = await addTicket({ title: 'Doing', column: 'Doing' })
    await addTicket({ title: 'Also doing', column: 'Doing' })
    await addTicket({ title: 'Todo', column: 'Todo' })
    const { body: board } = await call<BoardDetail>('GET', `/boards/${boardId}`)
    const column = board.columns.find((other) => other.name === 'Doing')!

    const archived = await call<Ticket[]>('POST', `/columns/${column.id}/archive`)
    assert.equal(archived.status, 200)
    assert.deepEqual(titles(archived.body), ['Also doing', 'Doing'])
    assert.ok(archived.body.every((ticket) => ticket.archived && ticket.version > doing.version))
    const after = await call<BoardDetail>('GET', `/boards/${boardId}`)
    assert.deepEqual(titles(after.body.tickets), ['Todo'])
    assert.equal(after.body.archivedCount, 2)
    const { body: activity } = await call<Activity[]>('GET', `/tickets/${doing.id}/activity`)
    assert.deepEqual(activity.at(-1), {
      ...activity.at(-1),
      type: 'archived',
      actor: 'tester',
      data: { column: 'Doing' },
    })

    // Archiving again leaves the archived tickets alone.
    assert.deepEqual((await call<Ticket[]>('POST', `/columns/${column.id}/archive`)).body, [])

    // Reordering within the column keeps it archived; moving it out unarchives it, and moving back doesn't archive it.
    assert.equal(
      (await call<Ticket>('POST', `/tickets/${doing.id}/move`, { column: 'Doing', position: 1 })).body.archived,
      true,
    )
    assert.equal((await call<Ticket>('POST', `/tickets/${doing.id}/move`, { column: 'Todo' })).body.archived, false)
    assert.equal((await call<Ticket>('POST', `/tickets/${doing.id}/move`, { column: 'Doing' })).body.archived, false)
  })

  const activityOf = async (id: string) => (await call<Activity[]>('GET', `/tickets/${id}/activity`)).body

  test('archives and unarchives one ticket, where it is', async () => {
    const ticket = await addTicket({ title: 'One', column: 'Doing' })

    const archived = await call<Ticket>('POST', `/tickets/${ticket.id}/archive`, { ifVersion: ticket.version })
    assert.equal(archived.status, 200)
    assert.equal(archived.body.archived, true)
    assert.equal(archived.body.columnId, ticket.columnId)
    assert.equal(archived.body.movedAt, ticket.movedAt)
    assert.equal(archived.body.version, ticket.version + 1)
    assert.partialDeepStrictEqual((await activityOf(ticket.id)).at(-1), {
      type: 'archived',
      data: { column: 'Doing', single: true },
    })

    // Again: nothing changes or is logged.
    const logged = (await activityOf(ticket.id)).length
    assert.deepEqual((await call<Ticket>('POST', `/tickets/${ticket.id}/archive`)).body, archived.body)
    assert.equal((await activityOf(ticket.id)).length, logged)

    const stale = await call('POST', `/tickets/${ticket.id}/unarchive`, { ifVersion: ticket.version })
    assert.equal(stale.status, 409)

    const unarchived = await call<Ticket>('POST', `/tickets/${ticket.id}/unarchive`)
    assert.equal(unarchived.status, 200)
    assert.equal(unarchived.body.archived, false)
    assert.equal(unarchived.body.movedAt, ticket.movedAt)
    assert.equal(unarchived.body.version, archived.body.version + 1)
    assert.partialDeepStrictEqual((await activityOf(ticket.id)).at(-1), {
      type: 'unarchived',
      data: { column: 'Doing' },
    })

    assert.deepEqual((await call<Ticket>('POST', `/tickets/${ticket.id}/unarchive`)).body, unarchived.body)
    assert.equal((await activityOf(ticket.id)).length, logged + 1)
    assert.equal((await call('POST', '/tickets/nope/archive')).status, 404)
    assert.equal((await call('POST', '/tickets/nope/unarchive')).status, 404)
  })

  test('archives a ticket unarchived after its days in the done column again after as many more', async () => {
    const done = await setUp()
    const get = async (days: number) => (await later(days, () => call<Ticket>('GET', `/tickets/${done.id}`))).body
    const { movedAt } = await get(0)

    const unarchived = await later(20, () => call<Ticket>('POST', `/tickets/${done.id}/unarchive`))
    assert.equal(unarchived.body.archived, false)
    assert.equal(unarchived.body.movedAt, movedAt)
    assert.equal((await get(26)).archived, false)
    assert.equal((await get(28)).archived, true)

    // Moving restarts the count from the move.
    await call('POST', `/tickets/${done.id}/move`, { column: 'Todo' })
    await call('POST', `/tickets/${done.id}/move`, { column: 'Done', force: true })
    assert.equal((await get(8)).archived, true)
  })

  test('archives and unarchives several tickets at once, after any move', async () => {
    const a = await addTicket({ title: 'A', column: 'Doing' })
    const b = await addTicket({ title: 'B', column: 'Doing' })
    const bulk = (body: object) =>
      call<{ tickets: Ticket[] }>('POST', `/boards/${boardId}/tickets/bulk`, { tickets: [a.id, b.id], ...body })
    const states = (tickets: Ticket[]) => tickets.map((ticket) => ticket.archived)

    const archived = await bulk({ archived: true })
    assert.equal(archived.status, 200)
    assert.deepEqual(states(archived.body.tickets), [true, true])

    const logged = (await activityOf(a.id)).length
    assert.deepEqual((await bulk({ archived: true })).body, archived.body)
    assert.equal((await activityOf(a.id)).length, logged)

    const unarchived = await bulk({ archived: false })
    assert.deepEqual(states(unarchived.body.tickets), [false, false])
    assert.deepEqual(
      unarchived.body.tickets.map((ticket) => ticket.movedAt),
      [a.movedAt, b.movedAt],
    )

    const moved = await bulk({ moveTo: 'Todo', archived: true })
    assert.deepEqual(states(moved.body.tickets), [true, true])
    const { body: board } = await call<BoardDetail>('GET', `/boards/${boardId}`)
    const todo = board.columns.find((column) => column.name === 'Todo')!
    assert.ok(moved.body.tickets.every((ticket) => ticket.columnId === todo.id))

    assert.equal((await bulk({ delete: true, archived: true })).status, 400)
  })

  test('agents claim no archived tickets', async () => {
    await addTicket({ title: 'Archived', column: 'Todo', priority: 'high' })
    const { body: board } = await call<BoardDetail>('GET', `/boards/${boardId}`)
    await call('POST', `/columns/${board.columns.find((other) => other.name === 'Todo')!.id}/archive`)
    await addTicket({ title: 'Open', column: 'Todo' })

    const claim = () => call<Ticket>('POST', `/boards/${boardId}/tickets/claim-next`, { agent: 'a', column: 'Todo' })
    assert.equal((await claim()).body.title, 'Open')
    assert.equal((await claim()).status, 404)
  })

  test('archiving the tickets of a missing column is a 404', async () => {
    assert.equal((await call('POST', '/columns/nope/archive')).status, 404)
  })

  test('rejects invalid archive ages', async () => {
    for (const archiveDoneDays of [0, 1.5, -1, '7']) {
      assert.equal((await call('PATCH', `/boards/${boardId}`, { archiveDoneDays })).status, 400)
    }
  })
})

describe('run records', () => {
  const run = (overrides: Record<string, unknown> = {}) => ({
    agent: 'claude/opus/high',
    outcome: 'finished',
    exitCode: 0,
    durationMs: 1_380_000,
    turns: 41,
    tokens: 1_234_567,
    costUsd: 1.2,
    message: 'Opened the pull request.',
    steps: [
      { tool: 'Bash', summary: 'npm test' },
      { tool: 'Edit', summary: 'src/app.ts', error: true },
    ],
    ...overrides,
  })

  test('records each run on the ticket and lists them newest first', async () => {
    const ticket = await addTicket({ title: 'A' })
    const first = await call<RunRecord>('POST', `/tickets/${ticket.id}/runs`, run())
    const second = await call<RunRecord>('POST', `/tickets/${ticket.id}/runs`, {
      agent: 'claude/opus/high',
      outcome: 'timed_out',
      exitCode: 124,
    })
    const { body: runs } = await call<RunRecord[]>('GET', `/tickets/${ticket.id}/runs`)

    assert.equal(first.status, 201)
    assert.deepEqual(first.body.steps, [
      { tool: 'Bash', summary: 'npm test', error: false },
      { tool: 'Edit', summary: 'src/app.ts', error: true },
    ])
    assert.equal(first.body.omittedSteps, null)
    assert.equal(first.body.tokens, 1_234_567)
    // A run that ended without a result has little more to say.
    assert.deepEqual(
      { ...second.body, id: 0, createdAt: '' },
      {
        id: 0,
        ticketId: ticket.id,
        agent: 'claude/opus/high',
        outcome: 'timed_out',
        exitCode: 124,
        durationMs: null,
        turns: null,
        tokens: null,
        costUsd: null,
        apiKey: false,
        message: '',
        steps: [],
        omittedSteps: null,
        createdAt: '',
      },
    )
    assert.deepEqual(
      runs.map((entry) => entry.outcome),
      ['timed_out', 'finished'],
    )
    assert.equal((await call<RunRecord[]>('GET', `/tickets/${ticket.id}/runs?limit=1`)).body.length, 1)
  })

  test('keeps records small: clips the message and keeps only the newest runs', async () => {
    const ticket = await addTicket({ title: 'A' })
    const long = await call<RunRecord>('POST', `/tickets/${ticket.id}/runs`, run({ message: 'x'.repeat(5000) }))
    for (let i = 0; i < RUN_RECORDS_KEPT; i++) {
      await call('POST', `/tickets/${ticket.id}/runs`, run({ turns: i }))
    }
    const { body: runs } = await call<RunRecord[]>('GET', `/tickets/${ticket.id}/runs?limit=${RUN_RECORDS_KEPT}`)

    assert.equal(long.body.message.length, RUN_MESSAGE_MAX)
    assert.equal(long.body.message.at(-1), '…')
    assert.equal(runs.length, RUN_RECORDS_KEPT)
    assert.ok(runs.every((entry) => entry.id !== long.body.id))
  })

  test('validates runs', async () => {
    const ticket = await addTicket({ title: 'A' })
    const tooMany = Array.from({ length: RUN_MAX_STEPS + 1 }, () => ({ tool: 'Read', summary: 'a.ts' }))
    const omitted = await call<RunRecord>(
      'POST',
      `/tickets/${ticket.id}/runs`,
      run({ omittedSteps: { after: 1, count: 300 } }),
    )

    assert.deepEqual(omitted.body.omittedSteps, { after: 1, count: 300 })
    assert.equal((await call('POST', `/tickets/${ticket.id}/runs`, run({ outcome: 'exploded' }))).status, 400)
    assert.equal((await call('POST', `/tickets/${ticket.id}/runs`, run({ steps: tooMany }))).status, 400)
    assert.equal(
      (await call('POST', `/tickets/${ticket.id}/runs`, run({ omittedSteps: { after: 5, count: 1 } }))).status,
      400,
    )
    assert.equal((await call('POST', '/tickets/nope/runs', run())).status, 404)
    assert.equal((await call('GET', `/tickets/${ticket.id}/runs?limit=0`)).status, 400)
  })
})
