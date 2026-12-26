import {
  AGENT_IDLE_MINUTES,
  type AgentEffort,
  ARCHIVE_BOARD_DAYS,
  BACKLOG_COLUMN,
  type BoardDetail,
  type BoardSummary,
  DEFAULT_ARCHIVE_DONE_DAYS,
  type TicketSize,
} from '../../shared/domain.ts'
import type { CreateBoardInput, UpdateBoardInput } from '../../shared/schemas.ts'
import { AGENT_RUNS, DAY_MS, newId, now, sql, touchBoard, updateRow } from '../db.ts'
import { badRequest, notFound } from '../errors.ts'
import { cancelledColumnsSql, createColumn, listColumns, resolveColumn } from './columns.ts'
import { listEpics } from './epics.ts'
import { listTags } from './tags.ts'
import { listTickets, WAITING_SINCE } from './tickets.ts'

interface BoardRow {
  id: string
  name: string
  description: string
  review_column_id: string | null
  done_column_id: string | null
  github_repo: string | null
  local_repo_path: string | null
  agent_enabled: number
  agent_name: string | null
  agent_model: string | null
  agent_effort: AgentEffort | null
  agent_concurrency: number | null
  agent_max_turns: number | null
  agent_max_build_gb: number | null
  agent_conflict_concurrency: number | null
  agent_conflict_model: string | null
  agent_conflict_effort: AgentEffort | null
  agent_ci_model: string | null
  agent_ci_effort: AgentEffort | null
  agent_backlog: number
  agent_all_skills: number
  agent_docker: number
  auto_merge: number
  ignore_billing_failures: number
  delete_merged_branches: number
  archive_done_days: number | null
  auto_archive: number
  approval_size: TicketSize | null
  notify_url: string | null
  agent_cleanup_requested_at: string | null
  archived_at: string | null
  unarchived_at: string | null
  /** Empty when no agent ever ran on it. */
  last_run_at: string
  running_count: number
  ticket_count: number
  waiting_count: number
  review_count: number
  backlog_count: number
  created_at: string
  updated_at: string
}

/** Whether the ticket `t` of the board `b` is still open: not in the done column or the cancelled one. */
const OPEN_TICKET = `
  t.column_id IS NOT b.done_column_id
  AND t.column_id NOT IN ${cancelledColumnsSql('b.id')}`

/** Whether the ticket or plan's run, last heard of in the column `seenAt`, is still going on. */
const isRunning = (seenAt: string) =>
  `run_started_at IS NOT NULL AND ${seenAt} >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-${AGENT_IDLE_MINUTES} minutes')`

/**
 * When an agent last ran on the board `b`: its last reported usage, the last run recorded on any of its tickets (not every
 * run reports usage), or the last heartbeat of a run on a ticket or plan that hasn't ended.
 */
const LAST_RUN_AT = `max(
  coalesce((SELECT created_at FROM token_usage WHERE board_id = b.id AND ${AGENT_RUNS} ORDER BY id DESC LIMIT 1), ''),
  coalesce((SELECT max((SELECT created_at FROM run_records WHERE ticket_id = t.id ORDER BY id DESC LIMIT 1))
    FROM tickets t WHERE t.board_id = b.id), ''),
  coalesce((SELECT max(agent_seen_at) FROM tickets WHERE board_id = b.id AND run_started_at IS NOT NULL), ''),
  coalesce((SELECT max(run_seen_at) FROM plans WHERE board_id = b.id AND run_started_at IS NOT NULL), ''))`

const SELECT_BOARDS = `
  SELECT b.*, (SELECT count(*) FROM tickets t WHERE t.board_id = b.id AND t.archived_at IS NULL AND ${OPEN_TICKET}) AS ticket_count,
    (SELECT count(*) FROM tickets t
     WHERE t.board_id = b.id AND t.archived_at IS NULL AND ${OPEN_TICKET} AND (t.approval = 'pending' OR ${WAITING_SINCE} IS NOT NULL))
      AS waiting_count,
    (SELECT count(*) FROM tickets WHERE column_id = b.review_column_id AND archived_at IS NULL) AS review_count,
    (SELECT count(*) FROM tickets WHERE archived_at IS NULL AND column_id IN
      (SELECT id FROM columns WHERE board_id = b.id AND lower(name) = '${BACKLOG_COLUMN}')) AS backlog_count,
    ${LAST_RUN_AT} AS last_run_at,
    (SELECT count(*) FROM tickets WHERE board_id = b.id AND ${isRunning('agent_seen_at')})
      + (SELECT count(*) FROM plans WHERE board_id = b.id AND ${isRunning('run_seen_at')}) AS running_count
  FROM boards b`

/** See `BoardSummary.archived`. Timestamps are all ISO strings in UTC, so they compare as text. */
function isArchived({ archived_at, auto_archive, unarchived_at, last_run_at, created_at }: BoardRow) {
  if (archived_at) return true
  if (!auto_archive) return false
  const activeAt = [last_run_at, unarchived_at ?? '', created_at].sort().at(-1)!
  return Date.parse(activeAt) < Date.now() - ARCHIVE_BOARD_DAYS * DAY_MS
}

const toBoard = (row: BoardRow): BoardSummary => ({
  id: row.id,
  name: row.name,
  description: row.description,
  reviewColumnId: row.review_column_id,
  doneColumnId: row.done_column_id,
  githubRepo: row.github_repo,
  localRepoPath: row.local_repo_path,
  agentEnabled: row.agent_enabled === 1,
  agentName: row.agent_name,
  agentModel: row.agent_model,
  agentEffort: row.agent_effort,
  agentConcurrency: row.agent_concurrency,
  agentMaxTurns: row.agent_max_turns,
  agentMaxBuildGb: row.agent_max_build_gb,
  agentConflictConcurrency: row.agent_conflict_concurrency,
  agentConflictModel: row.agent_conflict_model,
  agentConflictEffort: row.agent_conflict_effort,
  agentCiModel: row.agent_ci_model,
  agentCiEffort: row.agent_ci_effort,
  agentBacklog: row.agent_backlog === 1,
  agentAllSkills: row.agent_all_skills === 1,
  agentDocker: row.agent_docker === 1,
  autoMerge: row.auto_merge === 1,
  ignoreBillingFailures: row.ignore_billing_failures === 1,
  deleteMergedBranches: row.delete_merged_branches === 1,
  archiveDoneDays: row.archive_done_days,
  autoArchive: row.auto_archive === 1,
  approvalSize: row.approval_size,
  notifyUrl: row.notify_url,
  agentCleanupRequestedAt: row.agent_cleanup_requested_at,
  archived: isArchived(row),
  lastAgentRunAt: row.last_run_at || null,
  runningCount: row.running_count,
  ticketCount: row.ticket_count,
  waitingCount: row.waiting_count,
  reviewCount: row.review_count,
  backlogCount: row.backlog_count,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
})

export function listBoards(): BoardSummary[] {
  return sql.all<BoardRow>(`${SELECT_BOARDS} ORDER BY b.updated_at DESC`).map(toBoard)
}

export function getBoard(id: string): BoardSummary {
  const row = sql.get<BoardRow>(`${SELECT_BOARDS} WHERE b.id = ?`, id)
  if (!row) throw notFound('Board', id)
  return toBoard(row)
}

/** The board with its tickets, leaving out archived ones unless `archived` is set. */
export function getBoardDetail(id: string, { archived = false } = {}): BoardDetail {
  const tickets = listTickets(id)
  const shown = archived ? tickets : tickets.filter((ticket) => !ticket.archived)
  return {
    board: getBoard(id),
    columns: listColumns(id),
    tags: listTags(id),
    epics: listEpics(id),
    tickets: shown,
    archivedCount: tickets.length - shown.length,
  }
}

export function createBoard(input: CreateBoardInput): BoardSummary {
  const id = newId()
  const timestamp = now()
  sql.run(
    'INSERT INTO boards (id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    id,
    input.name,
    input.description ?? '',
    timestamp,
    timestamp,
  )
  for (const name of input.columns ?? []) createColumn(id, { name })
  const {
    name: _name,
    description: _description,
    columns: _columns,
    archiveDoneDays = DEFAULT_ARCHIVE_DONE_DAYS,
    ...settings
  } = input
  return updateBoard(id, { ...settings, archiveDoneDays })
}

export function updateBoard(id: string, input: UpdateBoardInput): BoardSummary {
  if (input.githubRepo && input.localRepoPath) {
    throw badRequest('Set either a GitHub repository or a local repository path, not both')
  }
  if (input.archived && input.agentEnabled) throw badRequest('An archived board has its agent switched off')
  touchBoard(id)
  // Switching the agent on brings an archived board back.
  const unarchive = input.archived === false || (!!input.agentEnabled && !getBoard(id).agentEnabled)
  const columnId = (ref: string | null | undefined) => (ref ? resolveColumn(id, ref).id : ref)
  updateRow('boards', id, {
    name: input.name,
    description: input.description,
    review_column_id: columnId(input.reviewColumn),
    done_column_id: columnId(input.doneColumn),
    // A board has a GitHub repository or a local one, not both: setting one clears the other.
    github_repo: input.localRepoPath ? null : input.githubRepo,
    local_repo_path: input.githubRepo ? null : input.localRepoPath,
    agent_enabled: input.archived ? false : input.agentEnabled,
    archived_at: input.archived ? now() : unarchive ? null : undefined,
    unarchived_at: unarchive ? now() : undefined,
    agent_name: input.agentName,
    agent_model: input.agentModel,
    agent_effort: input.agentEffort,
    agent_concurrency: input.agentConcurrency,
    agent_max_turns: input.agentMaxTurns,
    agent_max_build_gb: input.agentMaxBuildGb,
    agent_conflict_concurrency: input.agentConflictConcurrency,
    agent_conflict_model: input.agentConflictModel,
    agent_conflict_effort: input.agentConflictEffort,
    agent_ci_model: input.agentCiModel,
    agent_ci_effort: input.agentCiEffort,
    agent_backlog: input.agentBacklog,
    agent_all_skills: input.agentAllSkills,
    agent_docker: input.agentDocker,
    auto_merge: input.autoMerge,
    ignore_billing_failures: input.ignoreBillingFailures,
    delete_merged_branches: input.deleteMergedBranches,
    archive_done_days: input.archiveDoneDays,
    auto_archive: input.autoArchive,
    approval_size: input.approvalSize,
    notify_url: input.notifyUrl,
  })
  const board = getBoard(id)
  if (board.agentEnabled && !board.githubRepo && !board.localRepoPath) {
    throw badRequest('Set the GitHub or local repository before switching the agent on')
  }
  return board
}

export function deleteBoard(id: string) {
  touchBoard(id)
  sql.run('DELETE FROM boards WHERE id = ?', id)
}
