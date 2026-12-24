import {
  AGENT_IDLE_MINUTES,
  type AgentEffort,
  CANCELLED_COLUMN,
  PLAN_AGENT_STATUSES,
  PLAN_MAX_ATTEMPTS,
  type Plan,
  type PlanComment,
  type PlanCreatedTicket,
  type OverviewPlan,
  type PlanDetail,
  type PlanGranularity,
  type PlanProposal,
  type PlanRevision,
  type PlanRun,
  type PlanStatus,
} from '../../shared/domain.ts'
import {
  BOARD_TICKET_REF,
  creationOrder,
  planEpicKey,
  planTitle,
  planUrl,
  proposalProblems,
  withoutTickets,
} from '../../shared/plans.ts'
import type { z } from 'zod'
import type {
  applyPlanSchema,
  createPlanSchema,
  planCommentSchema,
  planHeartbeatSchema,
  postPlanRevisionSchema,
  updatePlanCommentSchema,
  updatePlanSchema,
} from '../../shared/schemas.ts'
import { newId, now, sql, touchBoard, updateRow, wakeAgent } from '../db.ts'
import { badRequest, conflict, HttpError, notFound } from '../errors.ts'
import { publish } from '../events.ts'
import { getColumn, listColumns, resolveColumn } from './columns.ts'
import { createEpic, listEpics } from './epics.ts'
import { createTag, listTags } from './tags.ts'
import { createTicket, isAgentOf } from './tickets.ts'

/**
 * A run that failed waits this many minutes before the next one, doubling with each failure in a row, so a plan that
 * keeps failing doesn't keep the agent busy; at `PLAN_MAX_ATTEMPTS` it waits for a person.
 */
const PLAN_RETRY_MINUTES = 2

interface PlanRow {
  id: string
  board_id: string
  number: number
  title: string
  goal: string
  status: PlanStatus
  granularity: PlanGranularity
  target_column_id: string | null
  agent_model: string | null
  agent_effort: AgentEffort | null
  created_by: string
  claimed_by: string | null
  run_started_at: string | null
  run_seen_at: string | null
  run_step: string | null
  run_tokens: number | null
  run_based_on: number | null
  stop_requested_at: string | null
  stop_requested_by: string | null
  failures: number
  failed_at: string | null
  last_error: string | null
  approved_by: string | null
  approved_at: string | null
  created_at: string
  updated_at: string
  revision: number
  proposal: string | null
  open_threads: number
  usage_runs: number
  usage_tokens: number | null
  usage_cost: number | null
  progress_total: number
  progress_done: number
}

interface RevisionRow {
  number: number
  author: string
  body: string
  proposal: string
  summary: string
  based_on: number
  created_at: string
}

interface CommentRow {
  id: string
  plan_id: string
  revision: number | null
  parent_id: string | null
  author: string
  body: string
  start_line: number | null
  end_line: number | null
  quote: string | null
  item_key: string | null
  submitted_at: string | null
  sent_seq: number | null
  resolved_by: string | null
  resolved_at: string | null
  created_at: string
  updated_at: string
}

/** Tickets a plan created that count towards its progress: all but cancelled ones (aliased `t`). */
const PLAN_TICKETS = `
  FROM plan_tickets pt JOIN tickets t ON t.id = pt.ticket_id
  WHERE pt.plan_id = p.id
    AND t.column_id NOT IN (SELECT id FROM columns WHERE board_id = p.board_id AND lower(name) = '${CANCELLED_COLUMN}')`

/** Whether the ticket `t` is finished: merged, or in the board's done column (its last column if it has none). */
const TICKET_DONE = `
  (t.pr_state = 'merged' OR t.column_id = coalesce(
    (SELECT done_column_id FROM boards WHERE id = p.board_id),
    (SELECT id FROM columns WHERE board_id = p.board_id ORDER BY position DESC LIMIT 1)))`

const SELECT_PLANS = `
  SELECT p.*,
    coalesce((SELECT max(number) FROM plan_revisions WHERE plan_id = p.id), 0) AS revision,
    (SELECT proposal FROM plan_revisions WHERE plan_id = p.id ORDER BY number DESC LIMIT 1) AS proposal,
    (SELECT count(*) FROM plan_comments WHERE plan_id = p.id AND parent_id IS NULL AND submitted_at IS NOT NULL
      AND resolved_at IS NULL) AS open_threads,
    (SELECT count(*) FROM token_usage WHERE plan_id = p.id) AS usage_runs,
    (SELECT sum(input_tokens + output_tokens + cache_read_tokens + cache_write_tokens) FROM token_usage
      WHERE plan_id = p.id) AS usage_tokens,
    (SELECT sum(cost_usd) FROM token_usage WHERE plan_id = p.id) AS usage_cost,
    (SELECT count(*) ${PLAN_TICKETS}) AS progress_total,
    (SELECT count(*) ${PLAN_TICKETS} AND ${TICKET_DONE}) AS progress_done
  FROM plans p`

const isAgentStatus = (status: PlanStatus) => (PLAN_AGENT_STATUSES as readonly string[]).includes(status)
const isClosed = (status: PlanStatus) => status === 'applied' || status === 'discarded'

/** When a run's claim lapses: no heartbeat for `AGENT_IDLE_MINUTES`. */
const lapsedBefore = () => new Date(Date.now() - AGENT_IDLE_MINUTES * 60_000).toISOString()

function runOf(row: PlanRow): PlanRun | null {
  if (!row.claimed_by || !row.run_seen_at || !row.run_started_at || row.run_seen_at < lapsedBefore()) return null
  return {
    agent: row.claimed_by,
    startedAt: row.run_started_at,
    seenAt: row.run_seen_at,
    step: row.run_step,
    tokens: row.run_tokens,
    stopRequested:
      row.stop_requested_at && row.stop_requested_by ? { at: row.stop_requested_at, by: row.stop_requested_by } : null,
  }
}

const parseProposal = (json: string) => JSON.parse(json) as PlanProposal

function toPlan(row: PlanRow): Plan {
  const proposal = row.proposal ? parseProposal(row.proposal) : null
  return {
    id: row.id,
    boardId: row.board_id,
    number: row.number,
    title: planTitle(row.title, row.goal),
    goal: row.goal,
    status: row.status,
    granularity: row.granularity,
    targetColumnId: row.target_column_id,
    agentModel: row.agent_model,
    agentEffort: row.agent_effort,
    createdBy: row.created_by,
    revision: row.revision,
    counts: proposal && {
      epics: proposal.epics.length,
      tags: proposal.tags.length,
      tickets: proposal.tickets.length,
      questions: proposal.questions.length,
    },
    openThreads: row.open_threads,
    run: runOf(row),
    failures: row.failures,
    lastError: row.last_error,
    approvedBy: row.approved_by,
    approvedAt: row.approved_at,
    progress: row.status === 'applied' ? { done: row.progress_done, total: row.progress_total } : null,
    usage: { runs: row.usage_runs, tokens: row.usage_tokens ?? 0, costUsd: row.usage_cost },
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

const toRevision = (row: RevisionRow): PlanRevision => ({
  number: row.number,
  author: row.author,
  body: row.body,
  proposal: parseProposal(row.proposal),
  summary: row.summary,
  createdAt: row.created_at,
})

const toComment = (row: CommentRow): PlanComment => ({
  id: row.id,
  planId: row.plan_id,
  revision: row.revision,
  parentId: row.parent_id,
  author: row.author,
  body: row.body,
  anchor:
    row.start_line !== null && row.end_line !== null
      ? { startLine: row.start_line, endLine: row.end_line, quote: row.quote ?? '' }
      : null,
  itemKey: row.item_key,
  pending: row.submitted_at === null,
  submittedAt: row.submitted_at,
  resolved: row.resolved_at !== null,
  resolvedBy: row.resolved_by,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
})

function getRow(id: string): PlanRow {
  const row = sql.get<PlanRow>(`${SELECT_PLANS} WHERE p.id = ?`, id)
  if (!row) throw notFound('Plan', id)
  return row
}

const ref = (row: Pick<PlanRow, 'number'>) => `P${row.number}`

function latestRevision(planId: string): RevisionRow | undefined {
  return sql.get<RevisionRow>('SELECT * FROM plan_revisions WHERE plan_id = ? ORDER BY number DESC LIMIT 1', planId)
}

/** Whether `author` is the plan's agent: the one whose run works on it, or that wrote its latest revision. */
function isPlanAgent(
  row: PlanRow,
  author: string,
  latest: Pick<RevisionRow, 'author'> | undefined = latestRevision(row.id),
) {
  return [row.claimed_by, latest?.author].some((agent) => agent && isAgentOf(agent, author))
}

/** The newest comment sent on the plan, by its `sent_seq` (0 when none is). */
const lastSent = (planId: string) =>
  sql.get<{ seq: number }>('SELECT coalesce(max(sent_seq), 0) AS seq FROM plan_comments WHERE plan_id = ?', planId)!.seq

/**
 * The comments the next revision answers: sent since the run that wrote the latest revision started (or since the plan
 * was created), other than by the plan's agent, in threads that aren't resolved.
 */
function feedbackOf(
  row: PlanRow,
  comments: CommentRow[],
  latest: Pick<RevisionRow, 'author' | 'based_on'> | undefined = latestRevision(row.id),
): CommentRow[] {
  const since = latest?.based_on ?? 0
  const resolved = new Set(comments.filter((c) => c.resolved_at).map((c) => c.id))
  return comments.filter(
    (comment) =>
      comment.sent_seq !== null &&
      comment.sent_seq > since &&
      !resolved.has(comment.parent_id ?? comment.id) &&
      !isPlanAgent(row, comment.author, latest),
  )
}

export function getPlan(id: string): Plan {
  return toPlan(getRow(id))
}

/** A plan with its revisions and comments; others' pending comments are left out, as only `actor` sees theirs. */
export function getPlanDetail(id: string, actor: string): PlanDetail {
  const row = getRow(id)
  const revisions = sql.all<RevisionRow>('SELECT * FROM plan_revisions WHERE plan_id = ? ORDER BY number', id)
  const comments = sql.all<CommentRow>(
    `SELECT * FROM plan_comments WHERE plan_id = ? AND (submitted_at IS NOT NULL OR author = ?)
     ORDER BY created_at, rowid`,
    id,
    actor,
  )
  const tickets = sql.all<PlanCreatedTicket>(
    `SELECT pt.key, pt.ticket_id AS ticketId, coalesce(t.number, pt.number) AS number
     FROM plan_tickets pt LEFT JOIN tickets t ON t.id = pt.ticket_id WHERE pt.plan_id = ? ORDER BY pt.rowid`,
    id,
  )
  return {
    ...toPlan(row),
    revisions: revisions.map(toRevision),
    comments: comments.map(toComment),
    feedback: feedbackOf(row, comments, revisions.at(-1)).map(toComment),
    tickets,
  }
}

/** The board's plans, newest first; only those in `statuses` when given. */
export function listPlans(boardId: string, statuses?: PlanStatus[]): Plan[] {
  const filter = statuses?.length ? `AND p.status IN (${statuses.map(() => '?').join(', ')})` : ''
  return sql
    .all<PlanRow>(`${SELECT_PLANS} WHERE p.board_id = ? ${filter} ORDER BY p.number DESC`, boardId, ...(statuses ?? []))
    .map(toPlan)
}

/** Every board's plans that wait for a person's review, longest waiting first. */
export function listPlansInReview(): OverviewPlan[] {
  return sql
    .all<
      Pick<PlanRow, 'id' | 'board_id' | 'number' | 'title' | 'goal'> &
        Pick<RevisionRow, 'author' | 'proposal' | 'created_at'> & { board_name: string }
    >(
      `SELECT p.id, p.board_id, p.number, p.title, p.goal, b.name AS board_name, r.author, r.proposal, r.created_at
       FROM plans p JOIN boards b ON b.id = p.board_id JOIN plan_revisions r ON r.plan_id = p.id
       WHERE p.status = 'review' AND r.number = (SELECT max(number) FROM plan_revisions WHERE plan_id = p.id)
       ORDER BY r.created_at, p.id`,
    )
    .map((row) => ({
      id: row.id,
      boardId: row.board_id,
      boardName: row.board_name,
      number: row.number,
      title: planTitle(row.title, row.goal),
      agent: row.author,
      since: row.created_at,
      questions: parseProposal(row.proposal).questions.length,
    }))
}

function assertOpen(row: PlanRow) {
  if (isClosed(row.status)) {
    throw conflict('plan_closed', `Plan ${ref(row)} is ${row.status === 'applied' ? 'approved already' : 'discarded'}`)
  }
}

/** The column a plan's tickets go to: `ref` when given, else its own setting, else the board's first column. */
function targetColumn(row: PlanRow, columnRef?: string | null) {
  if (columnRef) return resolveColumn(row.board_id, columnRef)
  if (row.target_column_id) return getColumn(row.target_column_id)
  const first = listColumns(row.board_id)[0]
  if (!first) throw badRequest('The board has no columns; create a column first')
  return first
}

/** Creates a plan for the board's agent to draft, and wakes the agent up for it. */
export function createPlan(boardId: string, input: z.output<typeof createPlanSchema>, actor: string): Plan {
  touchBoard(boardId)
  const targetColumnId = input.targetColumn ? resolveColumn(boardId, input.targetColumn).id : null
  const { number } = sql.get<{ number: number }>(
    'SELECT coalesce(max(number), 0) + 1 AS number FROM plans WHERE board_id = ?',
    boardId,
  )!
  const id = newId()
  const time = now()
  sql.run(
    `INSERT INTO plans (id, board_id, number, title, goal, granularity, target_column_id, agent_model, agent_effort,
       created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    boardId,
    number,
    input.title,
    input.goal,
    input.granularity,
    targetColumnId,
    input.agentModel ?? null,
    input.agentEffort ?? null,
    actor,
    time,
    time,
  )
  wakeAgent(boardId)
  return getPlan(id)
}

export function updatePlan(id: string, input: z.output<typeof updatePlanSchema>): Plan {
  const row = getRow(id)
  assertOpen(row)
  touchBoard(row.board_id)
  updateRow('plans', id, {
    title: input.title,
    goal: input.goal,
    granularity: input.granularity,
    target_column_id:
      input.targetColumn === undefined
        ? undefined
        : input.targetColumn === null
          ? null
          : resolveColumn(row.board_id, input.targetColumn).id,
    agent_model: input.agentModel,
    agent_effort: input.agentEffort,
    updated_at: now(),
  })
  return getPlan(id)
}

export function deletePlan(id: string) {
  const row = getRow(id)
  touchBoard(row.board_id)
  sql.run('DELETE FROM plans WHERE id = ?', id)
}

/** Drops a plan: nothing more happens on it, and a run working on it is stopped at its next heartbeat. */
export function discardPlan(id: string): Plan {
  const row = getRow(id)
  if (row.status === 'applied') throw conflict('plan_closed', `Plan ${ref(row)} is approved already`)
  touchBoard(row.board_id)
  sql.run(
    `UPDATE plans SET status = 'discarded', claimed_by = NULL, run_started_at = NULL, run_seen_at = NULL,
       run_step = NULL, run_tokens = NULL, stop_requested_at = NULL, stop_requested_by = NULL, updated_at = ?
     WHERE id = ?`,
    now(),
    id,
  )
  return getPlan(id)
}

/**
 * Takes a discarded plan up again: back to review, or to its agent if it has no revision yet. Its failed runs are
 * forgotten, so its agent tries again now. Feedback no revision answers yet waits in review to be sent again.
 */
export function reopenPlan(id: string): Plan {
  const row = getRow(id)
  if (row.status !== 'discarded') throw conflict('plan_not_discarded', `Plan ${ref(row)} isn't discarded`)
  touchBoard(row.board_id)
  const status: PlanStatus = row.revision ? 'review' : 'drafting'
  sql.run(
    'UPDATE plans SET status = ?, failures = 0, failed_at = NULL, last_error = NULL, updated_at = ? WHERE id = ?',
    status,
    now(),
    id,
  )
  if (status === 'drafting') wakeAgent(row.board_id)
  return getPlan(id)
}

/** Clears a plan's failed runs, so its agent tries again now. */
export function retryPlan(id: string): Plan {
  const row = getRow(id)
  if (!isAgentStatus(row.status)) {
    throw conflict('plan_not_waiting', `Plan ${ref(row)} doesn't wait for its agent (it is ${row.status})`)
  }
  touchBoard(row.board_id)
  sql.run('UPDATE plans SET failures = 0, failed_at = NULL, last_error = NULL, updated_at = ? WHERE id = ?', now(), id)
  wakeAgent(row.board_id)
  return getPlan(id)
}

/**
 * Has `agent` take a plan that waits for its agent, to write its next revision: until it posts one, lets go, or goes
 * quiet for `AGENT_IDLE_MINUTES`. Taking one it (or another name of the same agent) holds already renews the claim.
 */
export function claimPlan(id: string, agent: string): PlanDetail {
  const row = getRow(id)
  if (!isAgentStatus(row.status)) {
    throw conflict(
      'plan_not_waiting',
      row.status === 'review'
        ? `Plan ${ref(row)} waits for a person to review it, not for an agent`
        : `Plan ${ref(row)} is ${row.status === 'applied' ? 'approved already' : 'discarded'}`,
    )
  }
  const run = runOf(row)
  if (run && !isAgentOf(run.agent, agent)) {
    throw conflict('plan_claimed', `${run.agent} is working on plan ${ref(row)}`, { agent: run.agent })
  }
  touchBoard(row.board_id)
  const at = now()
  sql.run(
    `UPDATE plans SET claimed_by = ?, run_started_at = ?, run_seen_at = ?, run_step = ?, run_tokens = ?,
       run_based_on = ?, stop_requested_at = ?, stop_requested_by = ?
     WHERE id = ?`,
    agent,
    run?.startedAt ?? at,
    at,
    run?.step ?? null,
    run?.tokens ?? null,
    run ? (row.run_based_on ?? 0) : lastSent(id),
    run?.stopRequested?.at ?? null,
    run?.stopRequested?.by ?? null,
    id,
  )
  return getPlanDetail(id, agent)
}

/**
 * Has `agent` take the plan of the board that has waited for its agent longest: one that no run is working on, whose
 * runs haven't failed `PLAN_MAX_ATTEMPTS` times in a row, and whose last failed run was long enough ago. 404
 * `no_plan_available` when there is none.
 */
export function claimNextPlan(boardId: string, agent: string): PlanDetail {
  touchBoard(boardId)
  const rows = sql.all<PlanRow>(
    `${SELECT_PLANS} WHERE p.board_id = ? AND p.status IN ('drafting', 'revising') AND p.failures < ?
     ORDER BY p.updated_at, p.number`,
    boardId,
    PLAN_MAX_ATTEMPTS,
  )
  const due = (row: PlanRow) =>
    !row.failed_at || Date.parse(row.failed_at) + PLAN_RETRY_MINUTES * 2 ** (row.failures - 1) * 60_000 <= Date.now()
  const next = rows.find((row) => !runOf(row) && due(row))
  if (!next) throw new HttpError(404, 'no_plan_available', 'No plan waits for an agent')
  return claimPlan(next.id, agent)
}

/** The plan's run, which `actor` must be the agent of. */
function ownRun(row: PlanRow, actor: string) {
  if (!row.claimed_by || !isAgentOf(row.claimed_by, actor)) {
    throw conflict(
      'plan_not_claimed',
      row.claimed_by
        ? `${row.claimed_by} is working on plan ${ref(row)}, not ${actor}`
        : `No run is working on plan ${ref(row)}`,
    )
  }
}

/**
 * Notes that the run working on the plan goes on, and what it is doing. Answers whether someone asked it to stop.
 * 409 when the run no longer has the plan: it was discarded, or another run took it after this one went quiet.
 */
export function planHeartbeat(id: string, actor: string, input: z.output<typeof planHeartbeatSchema>) {
  const row = getRow(id)
  ownRun(row, actor)
  if (!isAgentStatus(row.status)) {
    throw conflict('plan_not_waiting', `Plan ${ref(row)} no longer waits for its agent (it is ${row.status})`)
  }
  const run = runOf(row)
  const step = input.step === undefined ? row.run_step : input.step || null
  const tokens = input.tokens ?? row.run_tokens
  sql.run(
    'UPDATE plans SET run_seen_at = ?, run_started_at = coalesce(run_started_at, ?), run_step = ?, run_tokens = ? WHERE id = ?',
    now(),
    now(),
    step,
    tokens,
    id,
  )
  if (!run || step !== run.step || tokens !== run.tokens) publish({ boardId: row.board_id })
  return { stopRequested: run?.stopRequested ?? null, status: row.status }
}

/**
 * The run working on the plan lets go of it without a revision. With an `error` it failed: that counts towards
 * `PLAN_MAX_ATTEMPTS`. A run someone asked to stop leaves the plan to them: back in review if it has a revision (their
 * feedback, sent or not, goes to the next one), else waiting for them to retry it. Letting go of a plan the run no
 * longer has changes nothing.
 */
export function releasePlan(id: string, actor: string, error: string | null): Plan {
  const row = getRow(id)
  if (!row.claimed_by || !isAgentOf(row.claimed_by, actor)) return toPlan(row)
  touchBoard(row.board_id)
  const at = now()
  sql.run(
    `UPDATE plans SET claimed_by = NULL, run_started_at = NULL, run_seen_at = NULL, run_step = NULL, run_tokens = NULL,
       stop_requested_at = NULL, stop_requested_by = NULL
     WHERE id = ?`,
    id,
  )
  if (row.stop_requested_by) {
    if (row.revision) {
      sql.run(`UPDATE plans SET status = 'review', updated_at = ? WHERE id = ?`, at, id)
    } else {
      sql.run(
        'UPDATE plans SET failures = ?, failed_at = ?, last_error = ?, updated_at = ? WHERE id = ?',
        PLAN_MAX_ATTEMPTS,
        at,
        `${row.stop_requested_by} stopped the agent's run. Retry it (after editing the goal, if need be) to have the agent draft the plan again.`,
        at,
        id,
      )
    }
  } else if (error) {
    sql.run(
      'UPDATE plans SET failures = failures + 1, failed_at = ?, last_error = ?, updated_at = ? WHERE id = ?',
      at,
      error,
      at,
      id,
    )
  }
  return getPlan(id)
}

/** Asks the run working on the plan to stop; its loop sees that at its next heartbeat. 409 `no_run` without one. */
export function requestPlanStop(id: string, actor: string): Plan {
  const row = getRow(id)
  const run = runOf(row)
  if (!run) throw conflict('no_run', `No agent run is working on plan ${ref(row)}, so there is nothing to stop`)
  if (run.stopRequested) return toPlan(row)
  touchBoard(row.board_id)
  sql.run('UPDATE plans SET stop_requested_at = ?, stop_requested_by = ? WHERE id = ?', now(), actor, id)
  wakeAgent(row.board_id)
  return getPlan(id)
}

/** What the board has that a proposal can refer to. */
function boardRefs(boardId: string) {
  return {
    epicTitles: listEpics(boardId).map((epic) => epic.title),
    ticketNumbers: sql
      .all<{ number: number }>('SELECT number FROM tickets WHERE board_id = ?', boardId)
      .map((row) => row.number),
  }
}

function getComment(planId: string, commentId: string): CommentRow {
  const row = sql.get<CommentRow>('SELECT * FROM plan_comments WHERE id = ? AND plan_id = ?', commentId, planId)
  if (!row) throw notFound('Plan comment', commentId)
  return row
}

/** The comment that starts the thread `comment` is in: itself, or the one it replies to. */
const rootOf = (comment: CommentRow) =>
  comment.parent_id ? sql.get<CommentRow>('SELECT * FROM plan_comments WHERE id = ?', comment.parent_id)! : comment

function insertComment(fields: {
  planId: string
  revision: number | null
  parentId: string | null
  author: string
  body: string
  anchor?: { startLine: number; endLine: number; quote: string } | null
  itemKey?: string | null
  submitted: boolean
  at: string
}) {
  const id = newId()
  sql.run(
    `INSERT INTO plan_comments (id, plan_id, revision, parent_id, author, body, start_line, end_line, quote, item_key,
       submitted_at, sent_seq, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    fields.planId,
    fields.revision,
    fields.parentId,
    fields.author,
    fields.body,
    fields.anchor?.startLine ?? null,
    fields.anchor?.endLine ?? null,
    fields.anchor?.quote ?? null,
    fields.itemKey ?? null,
    fields.submitted ? fields.at : null,
    fields.submitted ? lastSent(fields.planId) + 1 : null,
    fields.at,
    fields.at,
  )
  return id
}

function setResolved(commentId: string, by: string | null) {
  sql.run(
    'UPDATE plan_comments SET resolved_by = ?, resolved_at = ?, updated_at = ? WHERE id = ?',
    by,
    by ? now() : null,
    now(),
    commentId,
  )
}

/**
 * A new revision of the plan, from the agent working on it (or anyone, while no run is). Its proposal must hold up
 * (see `proposalProblems`), or it is turned down with 400 `invalid_proposal` and what to fix. Its replies answer
 * comments in their threads. The plan then waits for review, or for another revision when feedback came in during the
 * run; its run is over either way.
 */
export function postRevision(id: string, actor: string, input: z.output<typeof postPlanRevisionSchema>): PlanDetail {
  const row = getRow(id)
  assertOpen(row)
  const run = runOf(row)
  if (run && !isAgentOf(run.agent, actor)) {
    throw conflict('plan_claimed', `${run.agent} is working on plan ${ref(row)}`, { agent: run.agent })
  }
  const problems = proposalProblems(input.proposal, boardRefs(row.board_id))
  if (problems.length) {
    throw new HttpError(400, 'invalid_proposal', `The proposal doesn't hold up: ${problems.join('; ')}`, { problems })
  }
  const replies = input.replies.map((reply) => ({ ...reply, target: getComment(id, reply.comment) }))
  for (const { target } of replies) {
    if (target.submitted_at === null) throw badRequest(`Comment ${target.id} is a draft nobody has sent yet`)
  }
  touchBoard(row.board_id)
  const at = now()
  const author = input.agent ?? actor
  const number = row.revision + 1
  // A revision answers what was sent before its run started; one posted with no run, everything sent so far.
  const basedOn = run ? (row.run_based_on ?? 0) : lastSent(id)
  sql.run(
    `INSERT INTO plan_revisions (plan_id, number, author, body, proposal, summary, based_on, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    number,
    author,
    input.body,
    JSON.stringify(input.proposal),
    input.summary,
    basedOn,
    at,
  )
  for (const reply of replies) {
    const root = rootOf(reply.target)
    insertComment({
      planId: id,
      revision: root.revision,
      parentId: root.id,
      author,
      body: reply.body,
      submitted: true,
      at,
    })
    if (reply.resolve) setResolved(root.id, author)
  }
  // Feedback sent while this run worked is answered by the next one.
  const comments = sql.all<CommentRow>('SELECT * FROM plan_comments WHERE plan_id = ?', id)
  const pending = feedbackOf({ ...row, claimed_by: author }, comments, { author, based_on: basedOn })
  const status: PlanStatus = pending.length ? 'revising' : 'review'
  sql.run(
    `UPDATE plans SET status = ?, claimed_by = NULL, run_started_at = NULL, run_seen_at = NULL, run_step = NULL,
       run_tokens = NULL, stop_requested_at = NULL, stop_requested_by = NULL, failures = 0, failed_at = NULL,
       last_error = NULL, updated_at = ?
     WHERE id = ?`,
    status,
    at,
    id,
  )
  if (status === 'revising') wakeAgent(row.board_id)
  return getPlanDetail(id, actor)
}

/** Comments on a plan (see `PlanComment`). A person's reply in a resolved thread opens it again. */
export function addPlanComment(id: string, actor: string, input: z.output<typeof planCommentSchema>): PlanComment {
  const row = getRow(id)
  assertOpen(row)
  if (input.revision !== undefined && input.revision > row.revision) {
    throw badRequest(`Plan ${ref(row)} has no revision ${input.revision}`)
  }
  let revision = input.revision ?? (row.revision || null)
  let parentId: string | null = null
  if (input.parent) {
    const root = rootOf(getComment(id, input.parent))
    if (root.submitted_at === null && root.author !== actor) throw notFound('Plan comment', input.parent)
    parentId = root.id
    revision = root.revision
    if (root.resolved_at && !isPlanAgent(row, actor)) setResolved(root.id, null)
  }
  const revisionRow =
    revision === null
      ? undefined
      : sql.get<RevisionRow>('SELECT * FROM plan_revisions WHERE plan_id = ? AND number = ?', id, revision)
  if (input.anchor) {
    if (!revisionRow) throw badRequest('Plan has no revision to anchor the comment to yet')
    const lines = revisionRow.body.split('\n').length
    if (input.anchor.endLine > lines) {
      throw badRequest(`Revision ${revision} has ${lines} lines; the comment is anchored past them`)
    }
  }
  if (input.itemKey) {
    const proposal = revisionRow && parseProposal(revisionRow.proposal)
    const keys = new Set([...(proposal?.tickets ?? []), ...(proposal?.epics ?? [])].map((item) => item.key))
    if (!keys.has(input.itemKey))
      throw badRequest(`Revision ${revision ?? 0} proposes nothing with key ${input.itemKey}`)
  }
  touchBoard(row.board_id)
  const commentId = insertComment({
    planId: id,
    revision,
    parentId,
    author: actor,
    body: input.body,
    anchor: input.anchor,
    itemKey: input.itemKey,
    submitted: !input.pending,
    at: now(),
  })
  return toComment(getComment(id, commentId))
}

/** Edits a pending comment's body (its author only), or resolves or reopens the thread it is in. */
export function updatePlanComment(
  id: string,
  commentId: string,
  actor: string,
  input: z.output<typeof updatePlanCommentSchema>,
): PlanComment {
  const row = getRow(id)
  const comment = getComment(id, commentId)
  if (comment.submitted_at === null && comment.author !== actor) throw notFound('Plan comment', commentId)
  touchBoard(row.board_id)
  if (input.body !== undefined) {
    if (comment.author !== actor) throw conflict('not_author', 'Only its author can edit a comment')
    if (comment.submitted_at !== null)
      throw conflict('comment_sent', 'A sent comment can no longer be edited; reply instead')
    sql.run('UPDATE plan_comments SET body = ?, updated_at = ? WHERE id = ?', input.body, now(), commentId)
  }
  if (input.resolved !== undefined) setResolved(rootOf(comment).id, input.resolved ? actor : null)
  return toComment(getComment(id, commentId))
}

/** Deletes one of the actor's pending comments. Sent ones stay: the agent may have read them. */
export function deletePlanComment(id: string, commentId: string, actor: string) {
  const row = getRow(id)
  const comment = getComment(id, commentId)
  if (comment.author !== actor) throw conflict('not_author', 'Only its author can delete a comment')
  if (comment.submitted_at !== null) throw conflict('comment_sent', 'A sent comment can no longer be deleted')
  touchBoard(row.board_id)
  sql.run('DELETE FROM plan_comments WHERE id = ?', commentId)
}

/**
 * Sends the actor's pending comments, and an overall comment if given, to the plan's agent: a plan in review goes back
 * to it for a new revision, and the agent is woken up. A plan the agent is already on gets them in its next revision.
 * 409 `nothing_to_send` when there is no feedback at all.
 */
export function sendPlanFeedback(id: string, actor: string, body: string | undefined): PlanDetail {
  const row = getRow(id)
  assertOpen(row)
  const at = now()
  const { changes } = sql.run(
    `UPDATE plan_comments SET submitted_at = ?, sent_seq = ?, updated_at = ?
     WHERE plan_id = ? AND author = ? AND submitted_at IS NULL`,
    at,
    lastSent(id) + 1,
    at,
    id,
    actor,
  )
  if (body) {
    insertComment({
      planId: id,
      revision: row.revision || null,
      parentId: null,
      author: actor,
      body,
      submitted: true,
      at,
    })
  }
  // Comments sent by themselves (not as drafts) count too, for a plan in review: sending starts their revision.
  const waiting =
    row.status === 'review' && feedbackOf(row, sql.all<CommentRow>('SELECT * FROM plan_comments WHERE plan_id = ?', id))
  if (!changes && !body && !(waiting && waiting.length)) {
    throw conflict('nothing_to_send', 'There is no feedback to send: comment on the plan first')
  }
  touchBoard(row.board_id)
  sql.run(
    `UPDATE plans SET status = ?, failures = 0, failed_at = NULL, last_error = NULL, updated_at = ? WHERE id = ?`,
    row.status === 'review' ? 'revising' : row.status,
    at,
    id,
  )
  wakeAgent(row.board_id)
  return getPlanDetail(id, actor)
}

/**
 * Approves the plan's latest revision and creates everything it proposes, all at once: its new tags (with their
 * colors), its epics (reusing the board's of the same title), and its tickets, in the plan's column, with their
 * sub-tickets and their blockers written into their descriptions (`Blocked by #12`), so the board's agent works them in
 * order. Tickets in `exclude` are left out, and references to them dropped.
 */
export function applyPlan(id: string, actor: string, input: z.output<typeof applyPlanSchema>): PlanDetail {
  const row = getRow(id)
  assertOpen(row)
  const latest = latestRevision(id)
  if (!latest) throw conflict('plan_not_ready', `Plan ${ref(row)} has no revision to approve yet`)
  if (runOf(row)) {
    throw conflict('plan_busy', `The agent is writing a new revision of plan ${ref(row)}; approve it once that is in`)
  }
  if (input.revision !== undefined && input.revision !== latest.number) {
    throw conflict(
      'plan_changed',
      `Plan ${ref(row)} has a newer revision (${latest.number}) than the one approved (${input.revision}): look at it first`,
      { revision: latest.number },
    )
  }
  const full = parseProposal(latest.proposal)
  const keys = new Set(full.tickets.map((ticket) => ticket.key))
  const unknown = input.exclude.filter((key) => !keys.has(key))
  if (unknown.length) throw badRequest(`The plan proposes no ticket ${unknown.join(', ')}`)
  const proposal = withoutTickets(full, input.exclude)
  if (!proposal.tickets.length) throw badRequest('Every ticket is left out, so there is nothing to create')
  const problems = proposalProblems(proposal, boardRefs(row.board_id))
  if (problems.length) {
    throw conflict('plan_outdated', `The board changed since this revision: ${problems.join('; ')}`, { problems })
  }
  const column = targetColumn(row, input.column)
  touchBoard(row.board_id)

  // Tags with the colors the plan gives them; those its tickets name otherwise get theirs when the tickets are created.
  const usedTags = new Set(proposal.tickets.flatMap((ticket) => ticket.tags.map((tag) => tag.toLowerCase())))
  const existingTags = new Set(listTags(row.board_id).map((tag) => tag.name.toLowerCase()))
  for (const tag of proposal.tags) {
    const name = tag.name.toLowerCase()
    if (!usedTags.has(name) || existingTags.has(name)) continue
    createTag(row.board_id, { name: tag.name, color: tag.color ?? undefined })
    existingTags.add(name)
  }

  const epics = new Map<string, string>()
  const boardEpics = listEpics(row.board_id)
  for (const epic of proposal.epics) {
    const existing = boardEpics.find((other) => other.title.toLowerCase() === epic.title.toLowerCase())
    const created =
      existing ??
      createEpic(row.board_id, { title: epic.title, description: epic.description, color: epic.color ?? undefined })
    epics.set(epic.key, created.id)
  }

  const link = `Part of plan [${ref(row)}: ${planTitle(row.title, row.goal)}](${planUrl(row.board_id, row.id)}).`
  const created = new Map<string, { id: string; number: number }>()
  for (const ticket of creationOrder(proposal.tickets)) {
    const epicKey = planEpicKey(proposal, ticket.epic)
    const epic = epicKey ? epics.get(epicKey) : (ticket.epic ?? undefined)
    const parent = ticket.parent ? created.get(ticket.parent)?.id : undefined
    const made = createTicket(
      row.board_id,
      {
        title: ticket.title,
        description: ticket.description,
        column: column.id,
        priority: ticket.priority,
        tags: ticket.tags,
        epic,
        parent: parent ?? null,
        agentModel: ticket.agentModel,
        agentEffort: ticket.agentEffort as AgentEffort | null,
        repeat: ticket.repeat,
      },
      actor,
    )
    created.set(ticket.key, { id: made.id, number: made.number })
    sql.run(
      'INSERT INTO plan_tickets (plan_id, key, ticket_id, number) VALUES (?, ?, ?, ?)',
      id,
      ticket.key,
      made.id,
      made.number,
    )
  }
  // Blockers are written once every ticket has its number.
  for (const ticket of proposal.tickets) {
    const blockers = ticket.blockedBy.map((blocker) =>
      BOARD_TICKET_REF.test(blocker) ? blocker : `#${created.get(blocker)!.number}`,
    )
    const description = [ticket.description.trimEnd(), blockers.length ? `Blocked by ${blockers.join(', ')}` : '', link]
      .filter(Boolean)
      .join('\n\n')
    sql.run('UPDATE tickets SET description = ? WHERE id = ?', description, created.get(ticket.key)!.id)
  }

  const at = now()
  sql.run(
    `UPDATE plans SET status = 'applied', approved_by = ?, approved_at = ?, target_column_id = ?, claimed_by = NULL,
       run_started_at = NULL, run_seen_at = NULL, run_step = NULL, run_tokens = NULL, updated_at = ?
     WHERE id = ?`,
    actor,
    at,
    column.id,
    at,
    id,
  )
  // Drafts nobody sent are moot now.
  sql.run('DELETE FROM plan_comments WHERE plan_id = ? AND submitted_at IS NULL', id)
  return getPlanDetail(id, actor)
}
