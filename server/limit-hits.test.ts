import assert from 'node:assert/strict'
import { beforeEach, describe, test } from 'node:test'
import type { Activity, LimitHit, LimitHitResult, Overview, Ticket } from '../shared/domain.ts'
import { addTicket, boardId, call, notifications, useBoard } from './test-app.ts'

const AGENT = 'claude/opus/high'
const GB = 1024 ** 3

describe('limit hits', () => {
  let ticket: Ticket

  beforeEach(async () => {
    const { body } = await call<{ id: string }>('POST', '/boards', {
      name: 'Limited',
      columns: ['Todo', 'Doing', 'Review', 'Done'],
      reviewColumn: 'Review',
      doneColumn: 'Done',
      notifyUrl: 'https://ntfy.sh/my-board',
    })
    useBoard(body.id)
    ticket = await addTicket({ title: 'Build it' })
    await call('POST', `/tickets/${ticket.id}/claim`, { agent: AGENT, moveTo: 'Doing' })
  })

  const report = (input: Record<string, unknown> = {}) =>
    call<LimitHitResult>('POST', `/tickets/${ticket.id}/limit-hits`, {
      agent: AGENT,
      run: 'run-1',
      limit: 'memory',
      scope: 'run',
      value: 8 * GB,
      ...input,
    })
  const hit = async (input?: Record<string, unknown>) => (await report(input)).body
  const comment = (body: string, actor: string) => call('POST', `/tickets/${ticket.id}/comments`, { body }, actor)
  const read = async () => (await call<Ticket>('GET', `/tickets/${ticket.id}`)).body
  const activity = async (type: string) =>
    (await call<Activity[]>('GET', `/tickets/${ticket.id}/activity?type=${type}`)).body
  const sent = () => notifications.filter((notification) => notification.boardId === boardId)

  test('the first is recorded in the activity, and the ticket goes on', async () => {
    const { status, body } = await report({ process: 'node' })
    assert.equal(status, 201)
    assert.deepEqual(body, { hits: 1, stop: false })
    const [entry] = await activity('limit_hit')
    assert.equal(entry.actor, AGENT)
    assert.deepEqual(entry.data, { limit: 'memory', scope: 'run', value: 8 * GB, process: 'node', stop: false })
    const { waitingSince, limitStop, commentCount } = await read()
    assert.deepEqual([waitingSince, limitStop, commentCount], [null, null, 0])
    assert.equal(sent().length, 0)
  })

  test('the second, in another run, stops the ticket with one comment and one notification', async () => {
    await hit()
    assert.deepEqual(await hit({ run: 'run-2', limit: 'tasks', scope: 'all', value: 512 }), { hits: 2, stop: true })

    const stopped = await read()
    assert.ok(stopped.waitingSince)
    assert.deepEqual(stopped.limitStop, { limit: 'tasks', scope: 'all', value: 512, process: null, hits: 2 })
    const [said] = await activity('comment')
    assert.equal(said.actor, AGENT)
    const { body } = said.data as { body: string }
    assert.match(body, /process limit \(512\) for all runs together/)
    assert.match(body, /2 times/)
    assert.match(body, /Any comment here restarts it/)
    assert.ok(body.includes('[Settings > Resources](/settings/resources)'))
    assert.deepEqual(
      sent().map(({ kind, ticketNumber }) => [kind, ticketNumber]),
      [['attention', ticket.number]],
    )

    assert.deepEqual(await hit({ run: 'run-3' }), { hits: 3, stop: true })
    assert.equal((await read()).limitStop?.hits, 3)
    assert.equal((await activity('comment')).length, 1)
    assert.equal((await activity('limit_hit')).length, 3)
    assert.equal(sent().length, 1)
  })

  test("a person's comment makes it workable and counts from zero; an agent's doesn't", async () => {
    await hit()
    await comment('Trying with fewer workers', AGENT)
    assert.equal((await hit()).hits, 2)
    const before = sent().length
    for (const actor of [AGENT, 'claude', 'claude-loop', 'claude/sonnet/low']) await comment('Still here', actor)
    assert.ok((await read()).limitStop)
    assert.equal(sent().length, before, 'its comments while stopped ask nothing')
    assert.deepEqual(await hit(), { hits: 3, stop: true })

    await comment('Raised the limit', 'Hudson')
    const { waitingSince, limitStop } = await read()
    assert.deepEqual([waitingSince, limitStop], [null, null])
    assert.deepEqual(await hit(), { hits: 1, stop: false })
    assert.equal((await read()).waitingSince, null)

    // A new stop is news again.
    assert.deepEqual(await hit(), { hits: 2, stop: true })
    assert.ok((await read()).limitStop)
    assert.equal(sent().length, before + 1)
  })

  test("a comment by the agent on a ticket that was released doesn't reset the count", async () => {
    await hit()
    await call('POST', `/tickets/${ticket.id}/release`, { agent: AGENT })
    await comment('Released it', 'claude-loop')
    // Not the agent's ticket any more: recorded, without a comment.
    assert.deepEqual(await hit(), { hits: 2, stop: true })
    assert.equal((await activity('comment')).length, 1)
    assert.equal(sent().length, 0)
  })

  test('a run answering feedback in review stops too, and needs attention', async () => {
    await call('POST', `/tickets/${ticket.id}/review`, {
      agent: AGENT,
      pullRequest: 'https://github.com/acme/app/pull/1',
      comment: 'Done.',
    })
    assert.equal((await read()).waitingSince, null)
    await hit()
    await hit()
    assert.ok((await read()).limitStop)
    const { body } = await call<Overview>('GET', '/overview')
    const held = body.agents.flatMap((agent) => agent.tickets).find((other) => other.id === ticket.id)
    assert.ok(held?.waitingSince)

    // Submitted after all: it waits for its review as any other.
    await call('POST', `/tickets/${ticket.id}/review`, { agent: AGENT, comment: 'Done now.' })
    const { waitingSince, limitStop } = await read()
    assert.deepEqual([waitingSince, limitStop], [null, null])
  })

  test('a repeating ticket counts anew each time it is sent back', async () => {
    await call('PATCH', `/tickets/${ticket.id}`, {
      repeat: { schedule: { kind: 'interval', every: 1, unit: 'days' }, timeZone: 'UTC', end: null },
    })
    await hit()
    await hit()
    await call('POST', `/tickets/${ticket.id}/move`, { column: 'Done', force: true }, 'Hudson')
    const back = await call('POST', `/tickets/${ticket.id}/repeat`)
    assert.equal(back.status, 200, JSON.stringify(back.body))
    await call('POST', `/tickets/${ticket.id}/claim`, { agent: AGENT, moveTo: 'Doing' })
    assert.deepEqual(await hit(), { hits: 1, stop: false })
  })

  test('are listed over all boards, newest first', async () => {
    await hit({ process: 'node' })
    const first = ticket
    const { body: other } = await call<{ id: string }>('POST', '/boards', { name: 'Other', columns: ['Todo'] })
    useBoard(other.id)
    ticket = await addTicket({ title: 'Elsewhere' })
    await hit({ run: 'run-9', limit: 'disk', scope: 'all', value: 10 * GB })

    const { body: hits } = await call<LimitHit[]>('GET', '/system/guardrails/hits?limit=2')
    const { id, createdAt, ...latest } = hits[0]
    assert.ok(id > hits[1].id && createdAt)
    assert.deepEqual(latest, {
      boardId: other.id,
      boardName: 'Other',
      ticketId: ticket.id,
      ticketNumber: ticket.number,
      ticketTitle: 'Elsewhere',
      agent: AGENT,
      run: 'run-9',
      limit: 'disk',
      scope: 'all',
      value: 10 * GB,
      process: null,
      stopped: false,
    })
    assert.deepEqual([hits[1].ticketId, hits[1].boardName, hits[1].process], [first.id, 'Limited', 'node'])

    assert.equal((await call<LimitHit[]>('GET', '/system/guardrails/hits?limit=1')).body.length, 1)
    assert.equal((await call('GET', '/system/guardrails/hits?limit=0')).status, 400)
    await call('DELETE', `/tickets/${ticket.id}`)
    assert.equal((await call<LimitHit[]>('GET', '/system/guardrails/hits')).body[0].ticketId, first.id)
  })

  test('are refused when they make no sense', async () => {
    assert.equal((await report({ limit: 'cpu' })).status, 400)
    assert.equal((await report({ value: -1 })).status, 400)
    assert.equal(
      (
        await call('POST', '/tickets/nope/limit-hits', {
          agent: AGENT,
          run: 'r',
          limit: 'disk',
          scope: 'all',
          value: 1,
        })
      ).status,
      404,
    )
  })
})
