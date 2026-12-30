import {
  type Activity,
  type AgentRun,
  type AgentServices,
  type Attachment,
  BACKLOG_COLUMN,
  type BoardDetail,
  type BoardSummary,
  CANCELLED_COLUMN,
  type ClaudeUsage,
  type Color,
  colorForName,
  type Column,
  DEFAULT_ARCHIVE_DONE_DAYS,
  type Epic,
  type LiveRun,
  localPullRequestUrl,
  type LocalPullRequestComment,
  type LocalPullRequestDetail,
  type Overview,
  type Plan,
  type PlanComment,
  type PlanDetail,
  type PlanRevision,
  type PullRequest,
  type RunRecord,
  type SetupStatus,
  type Tag,
  type Ticket,
  type TicketSize,
} from '@shared/domain'
import { defaultAgentServices, defaultSetup, emptyClaudeUsage, emptyOverview } from './empty.ts'

const counters = new Map<string, number>()

function nextNumber(kind: string) {
  const next = (counters.get(kind) ?? 0) + 1
  counters.set(kind, next)
  return next
}

const nextId = (kind: string) => `${kind}-${nextNumber(kind)}`

/** Starts every kind's ids at 1 again, so building the same world twice gives the same ids. */
export const resetIds = () => counters.clear()

/** An ISO time this long before now. */
export const ago = ({ minutes = 0, hours = 0, days = 0 }: { minutes?: number; hours?: number; days?: number }) =>
  new Date(Date.now() - (minutes + 60 * (hours + 24 * days)) * 60_000).toISOString()

export function board(overrides: Partial<BoardSummary> = {}): BoardSummary {
  return {
    id: overrides.id ?? nextId('board'),
    name: 'Demo board',
    description: '',
    reviewColumnId: null,
    doneColumnId: null,
    githubRepo: 'acme/app',
    localRepoPath: null,
    agentEnabled: true,
    agentName: null,
    agentModel: null,
    agentEffort: null,
    agentConcurrency: null,
    agentMaxTurns: null,
    agentMaxBuildGb: null,
    agentConflictConcurrency: null,
    agentConflictModel: null,
    agentConflictEffort: null,
    agentCiModel: null,
    agentCiEffort: null,
    agentBacklog: false,
    agentAllSkills: false,
    agentDocker: false,
    autoMerge: false,
    ignoreBillingFailures: false,
    deleteMergedBranches: false,
    archiveDoneDays: DEFAULT_ARCHIVE_DONE_DAYS,
    autoArchive: true,
    approvalSize: null,
    notifyUrl: null,
    agentCleanupRequestedAt: null,
    archived: false,
    lastAgentRunAt: ago({ minutes: 1 }),
    runningCount: 0,
    ticketCount: 0,
    waitingCount: 0,
    reviewCount: 0,
    backlogCount: 0,
    createdAt: ago({ days: 30 }),
    updatedAt: ago({ minutes: 1 }),
    ...overrides,
  }
}

export function column(overrides: Partial<Column> = {}): Column {
  return {
    id: overrides.id ?? nextId('column'),
    boardId: 'board-1',
    name: 'Todo',
    color: 'gray',
    wipLimit: null,
    position: 0,
    ...overrides,
  }
}

export function tag(overrides: Partial<Tag> = {}): Tag {
  const name = overrides.name ?? 'feature'
  return { id: overrides.id ?? nextId('tag'), boardId: 'board-1', name, color: colorForName(name), ...overrides }
}

export function epic(overrides: Partial<Epic> = {}): Epic {
  const title = overrides.title ?? 'Epic'
  return {
    id: overrides.id ?? nextId('epic'),
    boardId: 'board-1',
    title,
    description: '',
    color: colorForName(title),
    progress: { done: 0, total: 0 },
    done: false,
    createdAt: ago({ days: 7 }),
    updatedAt: ago({ days: 1 }),
    ...overrides,
  }
}

export function ticket(overrides: Partial<Ticket> = {}): Ticket {
  return {
    id: overrides.id ?? nextId('ticket'),
    boardId: 'board-1',
    number: 1,
    columnId: 'column-1',
    title: 'Ticket',
    description: '',
    priority: 'none',
    assignee: null,
    dueDate: null,
    agentEffort: null,
    agentModel: null,
    agentDocker: null,
    noAutoMerge: false,
    agentUltracode: false,
    repeat: null,
    tagIds: [],
    pullRequest: null,
    position: 0,
    version: 1,
    commentCount: 0,
    attachmentCount: 0,
    usage: { runs: 0, tokens: 0, costUsd: null },
    run: null,
    waitingSince: null,
    limitStop: null,
    estimate: null,
    approval: null,
    movedAt: ago({ hours: 2 }),
    archived: false,
    autoMergeWait: null,
    parentId: null,
    subtickets: null,
    epicId: null,
    createdAt: ago({ days: 1 }),
    updatedAt: ago({ hours: 1 }),
    ...overrides,
  }
}

/** A run working a ticket right now (`Ticket.run`). */
export function agentRun(overrides: Partial<AgentRun> = {}): AgentRun {
  return {
    startedAt: ago({ minutes: 6 }),
    seenAt: ago({}),
    step: 'Reading the code',
    tokens: 48_000,
    stopRequested: null,
    ...overrides,
  }
}

/** The same run with its tool calls, for the world's `liveRuns`. */
export function liveRun(overrides: Partial<LiveRun> = {}): LiveRun {
  return {
    ...agentRun(),
    steps: [{ tool: 'Read', summary: 'src/app.ts', error: false }],
    omittedSteps: null,
    ...overrides,
  }
}

/** An open pull request with passing checks. Its URL follows from `repo` and `number`. */
export function pullRequest(overrides: Partial<PullRequest> = {}): PullRequest {
  const repo = overrides.repo ?? 'acme/app'
  const number = overrides.number ?? nextNumber('pull-request')
  const url = `https://github.com/${repo}/pull/${number}`
  return {
    url,
    repo,
    number,
    state: 'open',
    title: null,
    conflicts: false,
    checks: 'passing',
    failingChecks:
      overrides.checks === 'failing'
        ? [{ name: 'test', conclusion: 'failure', url: `${url}/checks`, excerpt: '1 test failed' }]
        : [],
    checkedAt: ago({ minutes: 1 }),
    ...overrides,
  }
}

interface EntryFields {
  ticketId: string
  actor?: string
  createdAt?: string
}

const entryFields = ({ ticketId, actor = 'claude/opus/medium', createdAt = ago({ minutes: 5 }) }: EntryFields) => ({
  id: nextNumber('activity'),
  ticketId,
  actor,
  createdAt,
})

export const createdEntry = ({ column: name = 'Todo', ...fields }: EntryFields & { column?: string }): Activity => ({
  ...entryFields(fields),
  type: 'created',
  data: { column: name },
})

export const commentEntry = ({ body, ...fields }: EntryFields & { body: string }): Activity => ({
  ...entryFields(fields),
  type: 'comment',
  data: { body },
})

/** The agent's plan for a ticket; `held` when it waits for approval. */
export const planEntry = ({
  body,
  estimate = 'M',
  held = false,
  ...fields
}: EntryFields & { body: string; estimate?: TicketSize; held?: boolean }): Activity => ({
  ...entryFields(fields),
  type: 'plan',
  data: { body, estimate, held },
})

export const moveEntry = ({ from, to, ...fields }: EntryFields & { from: string; to: string }): Activity => ({
  ...entryFields(fields),
  type: 'moved',
  data: { from, to },
})

/** An agent's run taking the ticket. */
export const runEntry = (fields: EntryFields): Activity => {
  const entry = entryFields(fields)
  return { ...entry, type: 'claimed', data: { assignee: entry.actor } }
}

export const pullRequestEntry = ({
  url,
  event = 'linked',
  ...fields
}: EntryFields & Partial<Extract<Activity, { type: 'pull_request' }>['data']> & { url: string }): Activity => ({
  ...entryFields(fields),
  type: 'pull_request',
  data: { url, event },
})

/** A finished run in a ticket's history. */
export function runRecord(overrides: Partial<RunRecord> = {}): RunRecord {
  return {
    id: overrides.id ?? nextNumber('run'),
    ticketId: 'ticket-1',
    agent: 'claude/opus/medium',
    outcome: 'finished',
    exitCode: 0,
    durationMs: 8 * 60_000,
    turns: 34,
    tokens: 420_000,
    costUsd: 1.2,
    apiKey: false,
    message: 'Opened a pull request.',
    steps: [
      { tool: 'Read', summary: 'src/app.ts', error: false },
      { tool: 'Edit', summary: 'src/app.ts', error: false },
      { tool: 'Bash', summary: 'npm test', error: false },
    ],
    omittedSteps: null,
    createdAt: ago({ minutes: 10 }),
    ...overrides,
  }
}

/**
 * A screenshot. The page loads its `url` by itself, not through `fetch`, so give it one that exists: an asset of the
 * demo or a `data:` URL.
 */
export function attachment(overrides: Partial<Attachment> = {}): Attachment {
  const id = overrides.id ?? nextId('attachment')
  return {
    id,
    ticketId: 'ticket-1',
    filename: 'screenshot.png',
    contentType: 'image/png',
    size: 240_000,
    actor: 'claude/opus/medium',
    createdAt: ago({ minutes: 4 }),
    url: `/api/attachments/${id}`,
    ...overrides,
  }
}

/** A plan waiting for review. */
export function plan(overrides: Partial<Plan> = {}): Plan {
  return {
    id: overrides.id ?? nextId('plan'),
    boardId: 'board-1',
    number: 1,
    title: 'Plan',
    goal: 'Add a feature',
    status: 'review',
    granularity: 'balanced',
    targetColumnId: null,
    agentModel: null,
    agentEffort: null,
    createdBy: 'sam',
    revision: 1,
    counts: { epics: 0, tags: 0, tickets: 0, questions: 0 },
    openThreads: 0,
    run: null,
    failures: 0,
    lastError: null,
    approvedBy: null,
    approvedAt: null,
    progress: null,
    usage: { runs: 1, tokens: 180_000, costUsd: 0.9 },
    createdAt: ago({ hours: 1 }),
    updatedAt: ago({ minutes: 10 }),
    ...overrides,
  }
}

export function planRevision(overrides: Partial<PlanRevision> = {}): PlanRevision {
  return {
    number: 1,
    author: 'claude/opus/high',
    body: '## Approach\n\nBuild it in small steps.',
    proposal: { epics: [], tags: [], tickets: [], questions: [] },
    summary: '',
    createdAt: ago({ minutes: 10 }),
    ...overrides,
  }
}

/** A comment on the whole of a plan's first revision, sent to its agent. */
export function planComment(overrides: Partial<PlanComment> = {}): PlanComment {
  const createdAt = overrides.createdAt ?? ago({ minutes: 5 })
  return {
    id: overrides.id ?? nextId('plan-comment'),
    planId: 'plan-1',
    revision: 1,
    parentId: null,
    author: 'sam',
    body: 'Looks good.',
    anchor: null,
    itemKey: null,
    pending: false,
    submittedAt: overrides.pending ? null : createdAt,
    resolved: false,
    resolvedBy: null,
    createdAt,
    updatedAt: createdAt,
    ...overrides,
  }
}

/** A plan with its revisions (oldest first) and comments; its revision number and counts follow from the last one. */
export function planDetail({
  revisions = [planRevision()],
  comments = [],
  feedback = [],
  tickets = [],
  ...overrides
}: Partial<PlanDetail> = {}): PlanDetail {
  const latest = revisions.at(-1)
  const base = plan({
    revision: latest?.number ?? 0,
    counts: latest
      ? {
          epics: latest.proposal.epics.length,
          tags: latest.proposal.tags.length,
          tickets: latest.proposal.tickets.length,
          questions: latest.proposal.questions.length,
        }
      : null,
    openThreads: comments.filter((comment) => !comment.parentId && !comment.resolved && !comment.pending).length,
    ...overrides,
  })
  return {
    ...base,
    revisions,
    comments: comments.map((comment) => ({ ...comment, planId: base.id })),
    feedback: feedback.map((comment) => ({ ...comment, planId: base.id })),
    tickets,
  }
}

/** An overview of 14 days, or `days`, with nothing in it but what it is given. */
export function overview({
  totals,
  ...overrides
}: Partial<Omit<Overview, 'totals'>> & { totals?: Partial<Overview['totals']> } = {}): Overview {
  const empty = emptyOverview(overrides.days ?? 14)
  return { ...empty, ...overrides, totals: { ...empty.totals, ...totals } }
}

/** A Max plan with usage to spare. */
export function claudeUsage(overrides: Partial<ClaudeUsage> = {}): ClaudeUsage {
  const at = ago({ minutes: 1 })
  return {
    ...emptyClaudeUsage(),
    reportedAt: at,
    plan: 'max',
    limitsAt: at,
    limits: [
      { label: 'Current session', percent: 32, resetsAt: ago({ hours: -3 }) },
      { label: 'Week, all models', percent: 41, resetsAt: ago({ days: -4 }) },
    ],
    ...overrides,
  }
}

/** Everything set up. */
export const setupStatus = (overrides: Partial<SetupStatus> = {}): SetupStatus => ({ ...defaultSetup(), ...overrides })

/** The agents on; name the boards whose loops run in `wanted` and `running`. */
export const agentServices = (overrides: Partial<AgentServices> = {}): AgentServices => ({
  ...defaultAgentServices(),
  ...overrides,
})

export function localPullRequestComment(overrides: Partial<LocalPullRequestComment> = {}): LocalPullRequestComment {
  const createdAt = overrides.createdAt ?? ago({ minutes: 5 })
  return {
    id: overrides.id ?? nextId('pull-request-comment'),
    body: 'Looks good.',
    author: 'sam',
    path: null,
    line: null,
    side: null,
    createdAt,
    updatedAt: createdAt,
    ...overrides,
  }
}

/** An open local pull request that merges cleanly. Its URL and comment count follow from the rest. */
export function localPullRequest(overrides: Partial<LocalPullRequestDetail> = {}): LocalPullRequestDetail {
  const boardId = overrides.boardId ?? 'board-1'
  const number = overrides.number ?? nextNumber('local-pull-request')
  const headSha = overrides.headSha ?? number.toString(16).padStart(40, 'a')
  const baseSha = overrides.baseSha ?? 'b'.repeat(40)
  const comments = overrides.comments ?? []
  return {
    boardId,
    number,
    url: localPullRequestUrl(boardId, number),
    ticketId: null,
    ticketNumber: null,
    title: 'Pull request',
    body: '',
    head: `feature-${number}`,
    base: 'main',
    state: 'open',
    author: 'claude/opus/medium',
    headSha,
    baseSha,
    mergeSha: null,
    closedBy: null,
    closedAt: null,
    commentCount: comments.length,
    comments,
    mergeability: (overrides.state ?? 'open') === 'open' ? { baseSha, headSha, conflicts: [] } : null,
    createdAt: ago({ minutes: 20 }),
    updatedAt: ago({ minutes: 5 }),
    ...overrides,
  }
}

/** The columns of a board that isn't given any. */
const DEFAULT_COLUMNS: { name: string; color: Color }[] = [
  { name: 'Backlog', color: 'gray' },
  { name: 'Todo', color: 'blue' },
  { name: 'In Progress', color: 'amber' },
  { name: 'Review', color: 'violet' },
  { name: 'Done', color: 'green' },
  { name: 'Cancelled', color: 'gray' },
]

/** A ticket for `boardDetail`, which can name its column, tags and epic instead of giving their ids. */
export type TicketSpec = Partial<Ticket> & {
  /** Name of its column; the first one when neither this nor `columnId` is given. */
  column?: string
  /** Names of its tags, added to the board when it doesn't have them. */
  tags?: string[]
  /** Title of its epic. */
  epic?: string
}

export interface BoardDetailSpec {
  board?: Partial<BoardSummary>
  /** Left to right, by name or with more about them. */
  columns?: readonly (string | Partial<Column>)[]
  tags?: readonly (string | Partial<Tag>)[]
  epics?: readonly (string | Partial<Epic>)[]
  /** In board order: a ticket's place in its column is its place here among that column's tickets. */
  tickets?: readonly TicketSpec[]
}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/**
 * A board whose parts agree with each other: board ids, ticket numbers, positions, the review and done columns (those
 * named Review and Done unless the board says otherwise), and the counts of the board, its epics and its sub-tickets.
 * All of those are worked out again when given an earlier `BoardDetail` with something changed in it, e.g.
 * `boardDetail({ ...detail, tickets: moved })`.
 */
export function boardDetail(spec: BoardDetailSpec = {}): BoardDetail {
  const boardId = spec.board?.id ?? nextId('board')
  const columns = (spec.columns ?? DEFAULT_COLUMNS).map((item, position) =>
    column({ ...(typeof item === 'string' ? { name: item } : item), boardId, position }),
  )
  const tags = (spec.tags ?? []).map((item) => tag({ ...(typeof item === 'string' ? { name: item } : item), boardId }))
  const epics = (spec.epics ?? []).map((item) =>
    epic({ ...(typeof item === 'string' ? { title: item } : item), boardId }),
  )

  const columnIdOf = (name: string) => {
    const found = columns.find((other) => sameName(other.name, name))
    if (!found) throw new Error(`boardDetail: no column "${name}"`)
    return found.id
  }
  const tagIdOf = (name: string) => {
    let found = tags.find((other) => sameName(other.name, name))
    if (!found) tags.push((found = tag({ name, boardId })))
    return found.id
  }
  const epicIdOf = (title: string) => {
    const found = epics.find((other) => other.title === title)
    if (!found) throw new Error(`boardDetail: no epic "${title}"`)
    return found.id
  }

  const specs = spec.tickets ?? []
  let lastNumber = Math.max(0, ...specs.map((item) => item.number ?? 0))
  const placed = new Map<string, number>()
  const tickets = specs.map(({ column: columnName, tags: tagNames, epic: epicTitle, ...item }) => {
    const columnId = columnName === undefined ? (item.columnId ?? columns[0]?.id) : columnIdOf(columnName)
    if (!columns.some((other) => other.id === columnId)) throw new Error(`boardDetail: no column with id "${columnId}"`)
    const position = placed.get(columnId) ?? 0
    placed.set(columnId, position + 1)
    return ticket({
      ...item,
      boardId,
      columnId,
      position,
      number: item.number ?? ++lastNumber,
      tagIds: [...new Set([...(item.tagIds ?? []), ...(tagNames ?? []).map(tagIdOf)])],
      epicId: epicTitle === undefined ? (item.epicId ?? null) : epicIdOf(epicTitle),
    })
  })

  const columnNamed = (name: string) => columns.find((other) => sameName(other.name, name))?.id ?? null
  const summary = board({
    reviewColumnId: columnNamed('Review'),
    doneColumnId: columnNamed('Done'),
    ...spec.board,
    id: boardId,
  })
  const cancelledId = columnNamed(CANCELLED_COLUMN)
  const backlogId = columnNamed(BACKLOG_COLUMN)
  const doneId = summary.doneColumnId ?? columns.at(-1)?.id
  /** Done and total of an epic's tickets or a ticket's sub-tickets, as the server counts them. */
  const progressOf = (items: Ticket[]) => {
    const counted = items.filter((item) => item.columnId !== cancelledId)
    const done = counted.filter((item) => item.columnId === doneId || item.pullRequest?.state === 'merged')
    return { done: done.length, total: counted.length }
  }
  const open = tickets.filter((item) => item.columnId !== summary.doneColumnId && item.columnId !== cancelledId)

  return {
    board: {
      ...summary,
      ticketCount: open.length,
      waitingCount: open.filter((item) => item.approval === 'pending' || item.waitingSince !== null).length,
      reviewCount: tickets.filter((item) => item.columnId === summary.reviewColumnId).length,
      backlogCount: tickets.filter((item) => item.columnId === backlogId).length,
    },
    columns,
    tags,
    epics: epics.map((item) => {
      const progress = progressOf(tickets.filter((other) => other.epicId === item.id))
      return { ...item, progress, done: progress.total > 0 && progress.done === progress.total }
    }),
    tickets: tickets.map((item) => {
      const progress = progressOf(tickets.filter((other) => other.parentId === item.id))
      return { ...item, subtickets: progress.total ? progress : null }
    }),
    archivedCount: tickets.filter((item) => item.archived).length,
  }
}
