import { LIMIT_HITS_BEFORE_STOP, type LimitHit, type LimitHitResult } from '../../shared/domain.ts'
import { GUARDRAILS_URL, limitLabel } from '../../shared/guardrails.ts'
import type { RecordLimitHit } from '../../shared/schemas.ts'
import { now, sql, touchBoard } from '../db.ts'
import { logActivity } from './activity.ts'
import { addComment, getTicket, isAgentOf } from './tickets.ts'

interface LimitHitRow {
  id: number
  board_id: string
  board_name: string
  ticket_id: string
  ticket_number: number
  ticket_title: string
  agent: string
  run: string
  limit: LimitHit['limit']
  scope: LimitHit['scope']
  value: number
  process: string | null
  stopped: number
  created_at: string
}

/** The latest hits over all boards, newest first. */
export function listLimitHits(limit: number): LimitHit[] {
  return sql
    .all<LimitHitRow>(
      `SELECT h.*, b.name AS board_name, t.number AS ticket_number, t.title AS ticket_title
       FROM limit_hits h JOIN boards b ON b.id = h.board_id JOIN tickets t ON t.id = h.ticket_id
       ORDER BY h.id DESC LIMIT ?`,
      limit,
    )
    .map((row) => ({
      id: row.id,
      boardId: row.board_id,
      boardName: row.board_name,
      ticketId: row.ticket_id,
      ticketNumber: row.ticket_number,
      ticketTitle: row.ticket_title,
      agent: row.agent,
      run: row.run,
      limit: row.limit,
      scope: row.scope,
      value: row.value,
      process: row.process,
      stopped: row.stopped === 1,
      createdAt: row.created_at,
    }))
}

/** What a stop tells people, as text for a notification. */
function stopMessage(hit: RecordLimitHit, hits: number) {
  const whose = hit.scope === 'run' ? 'for a single run' : 'for all runs together'
  const killed = hit.process ? `, and ${hit.process.replaceAll('`', '')} was killed` : ''
  return `The run was stopped at a hardware limit: it hit the ${limitLabel(hit)} ${whose}${killed}. Runs on this ticket have now hit a limit ${hits} times.`
}

/**
 * Records that a run on the ticket hit a hardware limit. From `LIMIT_HITS_BEFORE_STOP` hits on, over all its runs since
 * a person last commented, the run is to be stopped; the first time, its agent says so in a comment, which leaves the
 * ticket waiting for a person as a question does. `stopped` is that stop, to notify about once; null for other hits.
 */
export function recordLimitHit(
  ticketId: string,
  input: RecordLimitHit,
): { result: LimitHitResult; stopped: { key: string; message: string } | null } {
  const ticket = getTicket(ticketId)
  touchBoard(ticket.boardId)
  const counted = sql.all<{ agent: string; waits: number }>(
    'SELECT agent, waits FROM limit_hits WHERE ticket_id = ? AND counted = 1',
    ticketId,
  )
  const hits = counted.length + 1
  const stop = hits >= LIMIT_HITS_BEFORE_STOP
  // A ticket that was taken from the agent meanwhile isn't its to comment on. One given to another agent since the
  // last stop waits again only once that agent says so.
  const held = ticket.assignee !== null && isAgentOf(ticket.assignee, input.agent)
  const waits = stop && held && !counted.some((hit) => hit.waits && isAgentOf(hit.agent, input.agent))

  const { agent, run, limit, scope, value, process } = input
  const { lastInsertRowid } = sql.run(
    `INSERT INTO limit_hits
       (board_id, ticket_id, agent, run, "limit", scope, value, process, stopped, waits, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ticket.boardId,
    ticketId,
    agent,
    run,
    limit,
    scope,
    value,
    process,
    Number(stop),
    Number(waits),
    now(),
  )
  logActivity(ticketId, agent, 'limit_hit', { limit, scope, value, process, stop })
  if (!waits) return { result: { hits, stop }, stopped: null }

  const message = stopMessage(input, hits)
  // Ends in a question, so the agent loop takes a short "ok" for an answer in the review column too.
  const body = `${message}\n\nThe limits are in [Settings > Resources](${GUARDRAILS_URL}). Any comment here restarts it. Should it try again?`
  addComment(ticketId, body, agent)
  return { result: { hits, stop }, stopped: { key: `limit:${lastInsertRowid}`, message } }
}
