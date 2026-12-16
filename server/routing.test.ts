import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, mock, test } from 'node:test'
import {
  type AgentSuggestion,
  type Overview,
  type RoutingComparison,
  type Ticket,
  type TokenUsage,
} from '../shared/domain.ts'
import { sql } from './db.ts'
import { addTicket, boardId, call, useBoard } from './test-app.ts'

describe('routing', () => {
  beforeEach(async () => {
    const { body } = await call<{ id: string }>('POST', '/boards', {
      name: 'Routing',
      columns: ['Todo', 'In progress', 'Review', 'Done', 'Cancelled'],
      reviewColumn: 'Review',
      doneColumn: 'Done',
    })
    useBoard(body.id)
  })
  afterEach(() => mock.restoreAll())

  const claim = async (ticket: Ticket, agent = 'claude/opus/medium') =>
    (await call<Ticket>('POST', `/tickets/${ticket.id}/claim`, { agent, moveTo: 'In progress' })).body
  const run = async (ticket: Ticket, agent: string, costUsd: number | null = 1, tokens = {}) =>
    (
      await call<TokenUsage>('POST', `/tickets/${ticket.id}/usage`, {
        agent,
        inputTokens: 1000,
        outputTokens: 0,
        costUsd,
        ...tokens,
      })
    ).body
  const decide = (ticket: Ticket, column: 'Done' | 'Cancelled') =>
    call('POST', `/tickets/${ticket.id}/move`, { column, force: true })
  const comparison = async () =>
    (await call<AgentSuggestion>('GET', `/boards/${boardId}/agent-suggestion?title=Anything`)).body.routing

  /** A ticket claimed and worked at `agent` for `costUsd`, and ended in `column`. */
  async function routed(
    title: string,
    agent: string,
    column: 'Done' | 'Cancelled',
    costUsd: number,
    input: Record<string, unknown> = {},
  ) {
    const ticket = await addTicket({ title, ...input })
    await claim(ticket, agent)
    await run(ticket, agent, costUsd)
    await decide(ticket, column)
  }
  /** Settings a ticket names itself, with the tag that makes it similar to the other login bugs. */
  const haiku = { agentModel: 'haiku', agentEffort: 'low', tags: ['bug'] }

  test('records the source of each run: the default, or the ticket’s own setting', async () => {
    const plain = await addTicket({ title: 'Plain' })
    await claim(plain)
    assert.deepEqual((await run(plain, 'claude/opus/medium')).routing, { source: 'default' })

    const own = await addTicket({ title: 'Own', agentModel: 'sonnet', agentEffort: 'low' })
    await claim(own, 'claude/sonnet/low')
    assert.equal((await run(own, 'claude/sonnet/low')).routing?.source, 'ticket')
    // A ticket that names only its model is worked at the board's effort.
    const model = await addTicket({ title: 'Model only', agentModel: 'haiku' })
    await claim(model, 'claude/haiku/medium')
    assert.equal((await run(model, 'claude/haiku/medium')).routing?.source, 'ticket')

    // Neither its own setting nor the default, another agent's run, or a run on no ticket: no source.
    assert.equal((await run(plain, 'claude/fable/max')).routing, null)
    assert.equal((await run(plain, 'codex/opus/medium')).routing, null)
    const board = await call<TokenUsage>('POST', `/boards/${boardId}/usage`, {
      agent: 'claude/opus/medium',
      inputTokens: 10,
      outputTokens: 0,
    })
    assert.equal(board.body.routing, null)
  })

  test('works out the source of tickets claimed before routing was recorded', async () => {
    const ticket = await addTicket({ title: 'Assigned by hand', agentEffort: 'high' })
    await call('PATCH', `/tickets/${ticket.id}`, { assignee: 'claude/opus/high' })
    assert.equal((await run(ticket, 'claude/opus/high')).routing?.source, 'ticket')
    assert.equal((await run(ticket, 'claude/opus/medium')).routing?.source, 'default')
  })

  test('leaves out what an old database kept of a removed routing source', async () => {
    const ticket = await addTicket({ title: 'Old' })
    await claim(ticket)
    sql.run("UPDATE ticket_routes SET source = 'jev' WHERE ticket_id = ?", ticket.id)
    // The route's source is gone, so the run counts as the default it worked at.
    const { id, routing } = await run(ticket, 'claude/opus/medium')
    assert.deepEqual(routing, { source: 'default' })
    sql.run("UPDATE token_usage SET routing_source = 'jev' WHERE id = ?", id)
    await run(ticket, 'jev')

    const { body: usage } = await call<TokenUsage[]>('GET', `/tickets/${ticket.id}/usage`)
    assert.deepEqual(
      usage.map((entry) => [entry.agent, entry.routing]),
      [['claude/opus/medium', null]],
    )
    assert.equal((await call<Ticket>('GET', `/tickets/${ticket.id}`)).body.usage.runs, 1)
    const { body: overview } = await call<Overview>('GET', '/overview?days=7')
    assert.ok(!overview.agents.some((agent) => agent.name === 'jev'))
    assert.equal(overview.tickets.find((entry) => entry.id === ticket.id)?.usage.runs, 1)
    assert.equal((await comparison()).sources[0].source, 'default')
  })

  /** Claims a ticket that names sonnet/low, then clears that: only the recorded route still says where it came from. */
  async function claimThenClear(claimIt: (ticket: Ticket) => Promise<{ status: number; body: Ticket }>) {
    const ticket = await addTicket({ title: 'Own', agentModel: 'sonnet', agentEffort: 'low' })
    const claimed = await claimIt(ticket)
    assert.equal(claimed.status, 200)
    assert.equal(claimed.body.assignee, 'claude/sonnet/low')
    assert.ok(!('routed' in claimed.body))
    await call('PATCH', `/tickets/${ticket.id}`, { agentModel: null, agentEffort: null })
    return (await run(ticket, 'claude/sonnet/low')).routing
  }
  const claimById = (ticket: Ticket) =>
    call<Ticket>('POST', `/tickets/${ticket.id}/claim`, { agent: 'claude/sonnet/low' })
  const claimNext = () =>
    call<Ticket>('POST', `/boards/${boardId}/tickets/claim-next`, { agent: 'claude/sonnet/low', column: 'Todo' })

  test('claim and claim-next record the route as it was when the ticket was claimed', async () => {
    assert.deepEqual(await claimThenClear(claimById), { source: 'ticket' })
    assert.deepEqual(await claimThenClear(claimNext), { source: 'ticket' })
  })

  test('a route that can’t be recorded doesn’t fail the claim', async () => {
    const warn = mock.method(console, 'warn', () => {})
    sql.run(`CREATE TRIGGER no_routes BEFORE INSERT ON ticket_routes BEGIN SELECT RAISE(ABORT, 'no routes'); END`)
    try {
      assert.equal(await claimThenClear(claimById), null)
      assert.equal(await claimThenClear(claimNext), null)
    } finally {
      sql.run('DROP TRIGGER no_routes')
    }
    assert.equal(warn.mock.callCount(), 2)
  })

  test('compares cost per finished ticket of the history suggestion’s picks and the default', async () => {
    // Worked at haiku/low, $0.10 each: three similar ones finished, and one unlike them given up on.
    for (const index of [0, 1, 2]) await routed(`Fix login bug ${index}`, 'claude/haiku/low', 'Done', 0.1, haiku)
    await routed('Quarterly numbers', 'claude/haiku/low', 'Cancelled', 0.1, { ...haiku, tags: ['finance'] })
    // Worked at the default, opus/medium: all finished, $1 each. History would have picked haiku/low.
    for (const index of [3, 4, 5]) {
      await routed(`Fix login bug ${index}`, 'claude/opus/medium', 'Done', 1, { tags: ['bug'] })
    }
    // Still being worked: tells nothing yet.
    const open = await addTicket({ title: 'Open' })
    await claim(open)
    await run(open, 'claude/opus/medium')
    await call('POST', `/tickets/${(await addTicket({ title: 'Not claimed' })).id}/move`, { column: 'Done' })

    const routing = await comparison()
    assert.equal(routing.unit, 'usd')
    assert.equal(routing.verdict, null)
    const [historyStats, defaultStats] = routing.sources
    // The three it picked count at haiku/low's average (3/4 finished, $0.10), the rest at the default's.
    assert.deepEqual(historyStats, {
      source: 'history',
      tickets: 7,
      picked: 3,
      worked: 0,
      unmeasured: 0,
      finished: 6.25,
      successRate: 0.893,
      costUsd: 4.3,
      weightedTokens: 7000,
      costPerFinished: 0.688,
    })
    // The default counts its own tickets as they went and the haiku/low ones at opus/medium's average: $1 each.
    assert.equal(defaultStats.source, 'default')
    assert.equal(defaultStats.worked, 3)
    assert.equal(defaultStats.finished, 7)
    assert.equal(defaultStats.costPerFinished, 1)
  })

  test('weighs tokens by kind when runs report no cost', async () => {
    const ticket = await addTicket({ title: 'Local model' })
    await claim(ticket)
    await run(ticket, 'claude/opus/medium', null, {
      outputTokens: 100,
      cacheReadTokens: 100_000,
      cacheWriteTokens: 800,
    })
    await decide(ticket, 'Done')
    const routing = await comparison()
    assert.equal(routing.unit, 'tokens')
    // 1000 input + 100 output × 5 + 100,000 cache reads × 0.1 + 800 cache writes × 1.25.
    assert.deepEqual(
      routing.sources.map(({ source, costUsd, weightedTokens, costPerFinished }) => ({
        source,
        costUsd,
        weightedTokens,
        costPerFinished,
      })),
      [{ source: 'default', costUsd: null, weightedTokens: 12_500, costPerFinished: 12_500 }],
    )
  })

  test('names the cheapest source once each has enough finished tickets, in the overview too', async () => {
    for (let index = 0; index < 12; index++) {
      await routed(`Fix login bug ${index}`, 'claude/haiku/low', 'Done', 0.1, haiku)
      assert.equal((await comparison()).verdict, null)
    }
    for (let index = 12; index < 24; index++) {
      await routed(`Fix login bug ${index}`, 'claude/opus/medium', 'Done', 1, { tags: ['bug'] })
    }
    const routing = await comparison()
    assert.equal(routing.verdict, 'history')
    assert.deepEqual(
      routing.sources.map(({ source, finished, picked }) => ({ source, finished, picked })),
      [
        { source: 'history', finished: 24, picked: 21 },
        { source: 'default', finished: 24, picked: 24 },
      ],
    )
  })

  test('records the history suggestion’s pick when it is built on enough similar tickets', async () => {
    for (const index of [0, 1, 2]) {
      await routed(`Fix login bug ${index}`, 'claude/sonnet/low', 'Done', 0.2, {
        agentModel: 'sonnet',
        agentEffort: 'low',
        tags: ['bug'],
      })
    }
    // It picked nothing for itself yet, so it is the default and isn't compared.
    assert.deepEqual(
      (await comparison()).sources.map((source) => source.source),
      ['default'],
    )
    const ticket = await addTicket({ title: 'Fix login bug again', tags: ['bug'] })
    await claim(ticket)
    await run(ticket, 'claude/opus/medium', 1)
    await decide(ticket, 'Done')
    const routing: RoutingComparison = await comparison()
    const history = routing.sources.find((source) => source.source === 'history')!
    // History had too few similar tickets for the first three, so it fell back to the default, which the board has
    // too few tickets at to count them. It picked sonnet/low for the last one, counted at sonnet/low's average.
    assert.deepEqual(
      { picked: history.picked, tickets: history.tickets, unmeasured: history.unmeasured, costUsd: history.costUsd },
      { picked: 1, tickets: 1, unmeasured: 3, costUsd: 0.2 },
    )
  })
})
