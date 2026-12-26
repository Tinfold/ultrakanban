import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { ARCHIVE_BOARD_DAYS, type AgentServices, type BoardSummary, type Ticket } from '../shared/domain.ts'
import { DAY_MS, sql } from './db.ts'
import { call, github } from './test-app.ts'

describe('archived boards', () => {
  const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString()
  const LONG = ARCHIVE_BOARD_DAYS + 1
  /** A board created `age` days ago, with a ticket. */
  const create = async (age = LONG) => {
    const { body: board } = await call<BoardSummary>('POST', '/boards', { name: 'Quiet', columns: ['Todo'] })
    const { body: ticket } = await call<Ticket>('POST', `/boards/${board.id}/tickets`, { title: 'T', column: 'Todo' })
    sql.run('UPDATE boards SET created_at = ? WHERE id = ?', daysAgo(age), board.id)
    return { id: board.id, ticket: ticket.id }
  }
  const read = async (id: string) =>
    (await call<BoardSummary[]>('GET', '/boards')).body.find((board) => board.id === id)!
  const patch = (id: string, body: Record<string, unknown>) => call<BoardSummary>('PATCH', `/boards/${id}`, body)

  test('are those without an agent run for a while, however much people change them', async () => {
    const { id, ticket } = await create()
    await call('POST', `/tickets/${ticket}/comments`, { body: 'Still here' })
    const quiet = await read(id)
    assert.deepEqual([quiet.archived, quiet.lastAgentRunAt, quiet.runningCount], [true, null, 0])
    assert.equal((await read((await create(ARCHIVE_BOARD_DAYS - 1)).id)).archived, false)
  })

  test('come back with an agent’s run, for as long again', async () => {
    const { id, ticket } = await create()
    const usage = { agent: 'claude', inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 }
    assert.equal((await call('POST', `/tickets/${ticket}/usage`, usage)).status, 201)
    const ran = await read(id)
    assert.equal(ran.archived, false)
    assert.ok(ran.lastAgentRunAt)
    sql.run('UPDATE token_usage SET created_at = ? WHERE board_id = ?', daysAgo(LONG), id)
    assert.equal((await read(id)).archived, true)
  })

  test('count a run going on now, and one that ended without reporting usage', async () => {
    const { id, ticket } = await create()
    const now = new Date().toISOString()
    sql.run('UPDATE tickets SET run_started_at = ?, agent_seen_at = ? WHERE id = ?', daysAgo(1), now, ticket)
    const running = await read(id)
    assert.deepEqual([running.archived, running.runningCount, running.lastAgentRunAt], [false, 1, now])
    // One that stopped sending heartbeats isn't going on any more.
    sql.run('UPDATE tickets SET agent_seen_at = ? WHERE id = ?', daysAgo(1), ticket)
    assert.equal((await read(id)).runningCount, 0)

    sql.run('UPDATE tickets SET run_started_at = NULL WHERE id = ?', ticket)
    assert.equal((await read(id)).archived, true)
    sql.run(
      "INSERT INTO run_records (ticket_id, agent, outcome, message, steps, created_at) VALUES (?, 'a', 'failed', '', '[]', ?)",
      ticket,
      daysAgo(2),
    )
    assert.equal((await read(id)).archived, false)
  })

  test('are archived by hand with their agent switched off, and unarchived', async () => {
    github.repos.add('acme/quiet')
    const { id } = await create(0)
    await patch(id, { githubRepo: 'acme/quiet', agentEnabled: true })
    const archived = (await patch(id, { archived: true })).body
    assert.deepEqual([archived.archived, archived.agentEnabled], [true, false])
    assert.equal((await patch(id, { archived: true, agentEnabled: true })).status, 400)
    // Other changes leave it archived; switching the agent on doesn't.
    assert.equal((await patch(id, { name: 'Quieter' })).body.archived, true)
    assert.equal((await patch(id, { agentEnabled: true })).body.archived, false)
  })

  test('stay unarchived for as long as an agent’s run would keep them', async () => {
    const { id } = await create()
    assert.equal((await patch(id, { archived: false })).body.archived, false)
    sql.run('UPDATE boards SET unarchived_at = ? WHERE id = ?', daysAgo(LONG), id)
    assert.equal((await read(id)).archived, true)
  })

  test('are never archived for their age with autoArchive off, only by hand', async () => {
    const { id } = await create()
    const board = await read(id)
    assert.deepEqual([board.autoArchive, board.archived], [true, true])
    // Off brings one back that was archived for its age, and on again archives it.
    assert.equal((await patch(id, { autoArchive: false })).body.archived, false)
    assert.equal((await read(id)).archived, false)
    assert.equal((await patch(id, { autoArchive: true })).body.archived, true)
    await patch(id, { autoArchive: false })
    assert.equal((await patch(id, { archived: true })).body.archived, true)
    const { body: created } = await call<BoardSummary>('POST', '/boards', { name: 'Kept', autoArchive: false })
    assert.equal(created.autoArchive, false)
  })

  test('with a local repository, agents are wanted like any other', async () => {
    const { id } = await create(0)
    await patch(id, { localRepoPath: '/tmp/no-such-repository', agentEnabled: true })
    assert.ok((await call<AgentServices>('GET', '/system/agents/services')).body.wanted.includes(id))
  })
})
