export const PRIORITIES = ['none', 'low', 'medium', 'high', 'urgent'] as const
export type Priority = (typeof PRIORITIES)[number]

export const COLORS = ['gray', 'red', 'orange', 'amber', 'green', 'teal', 'blue', 'indigo', 'violet', 'pink'] as const
export type Color = (typeof COLORS)[number]

/** Deterministic, non-gray palette color for a name (tags, avatars). */
export function colorForName(name: string): Color {
  const hash = [...name.toLowerCase()].reduce((acc, char) => (acc * 31 + char.charCodeAt(0)) >>> 0, 7)
  return COLORS[1 + (hash % (COLORS.length - 1))]
}

export const AGENT_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const
export type AgentEffort = (typeof AGENT_EFFORTS)[number]

/**
 * Model aliases offered for a ticket; boards and tickets can also name a model in full, e.g. claude-opus-5-5, or one
 * that an Anthropic-compatible endpoint serves the agent instead of Claude, e.g. qwen3-coder:30b (see docs/agents.md).
 */
export const AGENT_MODELS = ['fable', 'opus', 'sonnet', 'haiku'] as const
export type AgentModelAlias = (typeof AGENT_MODELS)[number]

/** One-line hint on what each model suits and costs, shown in the model picker. */
export const AGENT_MODEL_HINTS: Record<AgentModelAlias, string> = {
  fable: 'Most capable, highest cost',
  opus: 'Hard or multi-file work, high cost',
  sonnet: 'Routine, well-scoped work, medium cost',
  haiku: 'Mechanical edits, lowest cost',
}

/** Whether a model is one of Claude's: an alias (`AGENT_MODELS`) or a full name such as claude-opus-5-5. */
export const isClaudeModel = (model: string) =>
  (AGENT_MODELS as readonly string[]).includes(model) || /^claude-/i.test(model)

/**
 * The model alias (`AGENT_MODELS`) a model name or a usage limit is about, as a word in it: `fable` for `fable`,
 * claude-fable-5-2 or the limit "Week, Fable". Null for other models (another provider's) and for limits that count
 * every model ("Current session", "Week, all models"). scripts/agent-loop/board.sh's `model_alias` does the same.
 */
export function modelAlias(name: string): AgentModelAlias | null {
  const words = name.toLowerCase().split(/[^a-z]+/)
  return AGENT_MODELS.find((alias) => words.includes(alias)) ?? null
}

/** What a board's agent runs as when the board doesn't say (see scripts/agent-board.sh). */
export const AGENT_DEFAULTS = {
  name: 'claude',
  model: 'opus',
  effort: 'medium',
  concurrency: 1,
  conflictConcurrency: 2,
  /** Model and effort for runs that only fix merge conflicts (`agentConflictModel`/`agentConflictEffort`). */
  conflictModel: 'sonnet',
  conflictEffort: 'medium',
  /** Model and effort for runs that only fix failing CI (`agentCiModel`/`agentCiEffort`). */
  ciModel: 'sonnet',
  ciEffort: 'medium',
} as const
/** Days after which a new board archives the tickets in its done column (`archiveDoneDays`). */
export const DEFAULT_ARCHIVE_DONE_DAYS = 31

/** What a Claude Console API key looks like (see `AgentApiKeyChange`), and what to say of anything else. */
export const AGENT_API_KEY_PATTERN = /^sk-ant-[A-Za-z0-9_-]+$/
export const AGENT_API_KEY_HINT = 'Not a Claude Console API key: those start with sk-ant-'

/** Days without an agent run after which a board is archived (see `BoardSummary.archived`). */
export const ARCHIVE_BOARD_DAYS = 31
/** Most runs a board's agent can work at once; each one needs its own git worktree and counts against Claude usage. */
export const AGENT_MAX_CONCURRENCY = 8

/**
 * A ticket counts as idle (no agent is working on it) when no agent has sent a heartbeat for it
 * (`POST /tickets/:id/heartbeat`) and nothing has happened on it for this long.
 */
export const AGENT_IDLE_MINUTES = 10

/**
 * Name of the tag that marks a ticket as a question (case-insensitive): it is answered in a comment rather than with a
 * pull request, so it can go to review and then to the done column without one.
 */
export const QUESTION_TAG = 'question'

/**
 * Name of the tag (case-insensitive) every ticket that repeats has (see `Ticket.repeat`): the board adds and removes it
 * as the setting changes. The tag itself doesn't make a ticket repeat: other tickets can have it like any tag.
 */
export const REPEATING_TAG = 'repeating'

/**
 * Name of the column (case-insensitive) where tickets nobody will work on go, e.g. when their pull request was closed
 * without merging. Sub-tickets there don't count towards their parent's progress.
 */
export const CANCELLED_COLUMN = 'cancelled'

/** Name of the column (case-insensitive) for tickets not yet ready to work on, counted on each board's summary. */
export const BACKLOG_COLUMN = 'backlog'

/**
 * Name of the column (case-insensitive) the board's agent claims tickets from: the default of the agent loop's
 * TODO_COLUMN. A ticket that becomes there to claim wakes the agent up (as does one in the backlog, on a board whose
 * agent works the backlog).
 */
export const TODO_COLUMN = 'todo'

/**
 * Name of the column (case-insensitive) the board's agent works its tickets in: the default of the agent loop's
 * IN_PROGRESS_COLUMN, which scripts/agent-board.sh keeps. Someone other than its agent moving a ticket the agent holds
 * into it asks for more work on it, so the board wakes the agent up for it, as for a comment.
 */
export const IN_PROGRESS_COLUMN = 'in progress'

export interface TicketTemplate {
  id: string
  name: string
  /** Starting description, including a `- [ ]` checklist where useful. */
  description: string
  tags: string[]
  agentEffort: AgentEffort | null
  agentModel: string | null
}

/** Starting points offered in the new-ticket form: a description, tags, and a model/effort already picked. */
export const TICKET_TEMPLATES: readonly TicketTemplate[] = [
  {
    id: 'bug',
    name: 'Bug',
    description:
      '## Steps to reproduce\n\n## Expected\n\n## Actual\n\n- [ ] Find the cause\n- [ ] Fix it\n- [ ] Add a test that would have caught it',
    tags: ['bug'],
    agentEffort: 'high',
    agentModel: 'opus',
  },
  {
    id: 'feature',
    name: 'Feature',
    description: '## What\n\n## Why\n\n- [ ] Implement it\n- [ ] Tests',
    tags: ['feature'],
    agentEffort: 'medium',
    agentModel: 'opus',
  },
  {
    id: 'small',
    name: 'Small change',
    description: '## What to change\n\n- [ ] Make the change\n- [ ] Check it',
    tags: ['chore'],
    agentEffort: 'low',
    agentModel: 'sonnet',
  },
  {
    id: 'question',
    name: 'Question',
    description: '',
    tags: [QUESTION_TAG],
    agentEffort: 'low',
    agentModel: 'sonnet',
  },
] as const

/**
 * A run on a ticket looks stalled when its agent hasn't sent a heartbeat for this long. scripts/agent-loop.sh sends
 * one every 30 seconds by default (TICKET_CHECK_SECONDS).
 */
export const AGENT_RUN_STALLED_MINUTES = 3

/** Sizes an agent estimates a ticket at when it posts its plan (`POST /tickets/:id/plan`), smallest first. */
export const TICKET_SIZES = ['S', 'M', 'L'] as const
export type TicketSize = (typeof TICKET_SIZES)[number]

/**
 * Whether a ticket estimated at `size` waits for a person's approval on a board that holds tickets of `approvalSize`
 * and larger (see `BoardSummary.approvalSize`).
 */
export const needsApproval = (size: TicketSize, approvalSize: TicketSize | null) =>
  approvalSize !== null && TICKET_SIZES.indexOf(size) >= TICKET_SIZES.indexOf(approvalSize)

/**
 * Where a ticket is with approval of its agent's plan: `pending` while the agent waits for a person to approve it
 * (`POST /tickets/:id/approve`) before it works the ticket, `approved` once someone has.
 */
export type Approval = 'pending' | 'approved'

/**
 * Name a board's agent claims tickets under: `<agent>/<model>/<effort>`, e.g. `claude/opus/high`. The agent name
 * itself belongs to the board's controller (scripts/agent-loop.sh), which starts one of these workers per run.
 */
export function agentWorkerName(board: Pick<BoardSummary, 'agentName' | 'agentModel' | 'agentEffort'>) {
  const { name, model, effort } = AGENT_DEFAULTS
  return `${board.agentName ?? name}/${board.agentModel ?? model}/${board.agentEffort ?? effort}`
}

/**
 * Whether a name is the board's agent's: its own (`agentName`), its loop's (`<agent>-loop`) or one of its workers'
 * (`<agent>/<model>/<effort>`), as scripts/agent-loop.sh's `ours` tells. Tickets anyone else holds aren't the loop's to
 * work: an agent or a person works them on their own, e.g. through the API.
 */
export function isBoardAgent(board: Pick<BoardSummary, 'agentName'>, name: string) {
  const agent = board.agentName ?? AGENT_DEFAULTS.name
  return name === agent || name === `${agent}-loop` || name.startsWith(`${agent}/`)
}

/**
 * The parts of an `<agent>/<model>/<effort>` name (see `agentWorkerName`): the agent first, the effort last and the
 * model everything in between, so model names with slashes work too (`opencode/openrouter/qwen/qwen3-coder/high`).
 * The effort is whatever the agent calls it: agents other than Claude Code have their own levels (`minimal`) or
 * `default` for models without any. An `<agent>/<model>` name has no effort. Null for other names, e.g. a person's.
 */
export function parseWorkerName(name: string): { agent: string; model: string; effort: string | null } | null {
  const parts = name.split('/')
  if (parts.length < 2 || parts.some((part) => !part)) return null
  if (parts.length === 2) return { agent: parts[0], model: parts[1], effort: null }
  return { agent: parts[0], model: parts.slice(1, -1).join('/'), effort: parts[parts.length - 1] }
}

/**
 * The model a run under an `<agent>/<model>/<effort>` name (see `parseWorkerName`) runs, e.g. `opus` for
 * `claude/opus/high` or `gpt-5-codex` for `codex/gpt-5-codex/minimal`; null for other names.
 */
export function workerModel(agent: string) {
  return parseWorkerName(agent)?.model ?? null
}

/**
 * The model and effort a run under an `<agent>/<model>/<effort>` name (see `parseWorkerName`) works at, e.g.
 * `{ model: 'opus', effort: 'high' }` for `claude/opus/high`; null for other names and for efforts the board's agent
 * doesn't have (`AGENT_EFFORTS`).
 */
export function workerSetting(agent: string): { model: string; effort: AgentEffort } | null {
  const worker = parseWorkerName(agent)
  const isEffort = (AGENT_EFFORTS as readonly string[]).includes(worker?.effort ?? '')
  return worker && isEffort ? { model: worker.model, effort: worker.effort as AgentEffort } : null
}

export const PULL_REQUEST_STATES = ['unknown', 'open', 'draft', 'merged', 'closed'] as const
/** `unknown` until GitHub has been checked (or when it can't be reached). */
export type PullRequestState = (typeof PULL_REQUEST_STATES)[number]

const CHECK_STATUSES = ['pending', 'passing', 'failing'] as const
/**
 * The combined status of the checks on the pull request's head commit: its check runs (GitHub Actions and other GitHub
 * apps) and its commit statuses (older CI integrations) together. `failing` once any of them didn't pass, otherwise
 * `pending` while any is still running, otherwise `passing`.
 */
export type CheckStatus = (typeof CHECK_STATUSES)[number]

/** Most failing checks a pull request keeps (see `PullRequest.failingChecks`). */
export const MAX_FAILING_CHECKS = 20
/** Failing check runs whose details (annotations or output) are fetched for an excerpt, the first ones by name. */
export const FAILING_CHECK_EXCERPTS = 3
/** Longest excerpt kept of why a check failed. */
export const FAILING_CHECK_EXCERPT_MAX = 600

/**
 * What a check's excerpt says when CI didn't run because of the account's billing (failed payments, a spending limit,
 * used-up minutes), not because the code failed. The billing part of the agent loop's `INFRA_PATTERN`.
 */
const BILLING_FAILURE =
  /billing|spending limit|payments have failed|account is locked|account has been locked|minutes quota|exceeded .*(minutes|quota)/i

/** Whether a failing check failed because of billing (see `BILLING_FAILURE`); false when it has no excerpt. */
export const isBillingFailure = (check: Pick<FailingCheck, 'excerpt'>) =>
  !!check.excerpt && BILLING_FAILURE.test(check.excerpt)

/**
 * A check on the pull request's head commit that didn't pass, counted the way the agent loop counts them
 * (scripts/agent-loop/ci.sh): a check run that completed as `failure`, `timed_out`, `startup_failure` or
 * `action_required`, or a commit status in `failure` or `error`. Cancelled, skipped, neutral and stale ones aren't.
 */
export interface FailingCheck {
  /** The check run's name (e.g. a GitHub Actions job's) or the commit status's context. */
  name: string
  /** How it ended: the check run's conclusion, or the commit status's state. */
  conclusion: string
  /** Where to see it: the check run's or commit status's details page; null when it has none. */
  url: string | null
  /**
   * A short excerpt of why it failed, from the check run's failure annotations or its output's title and summary, at
   * most `FAILING_CHECK_EXCERPT_MAX` characters. Only the first `FAILING_CHECK_EXCERPTS` failing check runs have one
   * (to spare GitHub's rate limit), or all of them while each one's says it failed for billing (see
   * `isBillingFailure`), and commit statuses give their description. Null when there is none.
   */
  excerpt: string | null
}

export interface PullRequest {
  /** A GitHub pull request's URL, or a local pull request's link (`/b/<board>/pr/<number>`, see `LocalPullRequest`). */
  url: string
  /** `owner/name`; for a local pull request `local/<the folder name of the board's local repository>`. */
  repo: string
  number: number
  state: PullRequestState
  title: string | null
  /** Whether GitHub last found that it can't merge cleanly into its base branch (only open and draft ones). */
  conflicts: boolean
  /** Combined status of its checks (see `CheckStatus`); `null` when it has none, or isn't open or draft. */
  checks: CheckStatus | null
  /**
   * The checks of its head commit that didn't pass, by name, at most `MAX_FAILING_CHECKS`; empty unless `checks` is
   * `failing`.
   */
  failingChecks: FailingCheck[]
  checkedAt: string | null
}

const PULL_REQUEST_URL = /^https?:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)(?:[/?#].*)?$/

/** Parses a GitHub pull request URL (also accepts sub-pages like `/files`). */
export function parsePullRequestUrl(url: string) {
  const match = PULL_REQUEST_URL.exec(url.trim())
  if (!match) return null
  const [, owner, name, number] = match
  return {
    url: `https://github.com/${owner}/${name}/pull/${number}`,
    owner,
    name,
    repo: `${owner}/${name}`,
    number: Number(number),
  }
}

const LOCAL_PULL_REQUEST_URL = /^(?:https?:\/\/[^/]+)?\/b\/([\w-]+)\/pr\/(\d+)(?:[/?#].*)?$/

/**
 * Parses the link of a local pull request (see `LocalPullRequest`), `/b/<board>/pr/<number>`, also with the board's
 * host in front (`http://localhost:4317/b/...`) or a sub-page after it.
 */
export function parseLocalPullRequestUrl(url: string) {
  const match = LOCAL_PULL_REQUEST_URL.exec(url.trim())
  if (!match) return null
  const [, boardId, number] = match
  return { url: localPullRequestUrl(boardId, Number(number)), boardId, number: Number(number) }
}

export const localPullRequestUrl = (boardId: string, number: number) => `/b/${boardId}/pr/${number}`

export const LOCAL_PULL_REQUEST_STATES = ['open', 'merged', 'closed'] as const
export type LocalPullRequestState = (typeof LOCAL_PULL_REQUEST_STATES)[number]

/**
 * A pull request that lives on the board rather than on GitHub, for a board with a local repository
 * (`BoardSummary.localRepoPath`): its head branch is merged into its base branch in that repository. The ticket it was
 * opened for links it as its `pullRequest`, by `url`.
 */
export interface LocalPullRequest {
  boardId: string
  /** Numbered per board, from 1. */
  number: number
  /** `/b/<board>/pr/<number>`, the page that shows it, and its ticket's `pullRequest.url`. */
  url: string
  /** The ticket it was opened for; null once that ticket is deleted. */
  ticketId: string | null
  ticketNumber: number | null
  title: string
  /** Markdown. */
  body: string
  /** The branch whose commits it merges. */
  head: string
  /** The branch it merges them into. */
  base: string
  state: LocalPullRequestState
  /** Who opened it (their `X-Actor`). */
  author: string
  /**
   * The head and base commits once it is merged or closed, so its diff and commits stay readable after its branches
   * move on or are deleted; null while open (its branches' commits count then) or when a branch was gone.
   */
  headSha: string | null
  baseSha: string | null
  /** The merge commit; null unless merged, or when its commits were in the base already. */
  mergeSha: string | null
  /** Who merged or closed it, and when. */
  closedBy: string | null
  closedAt: string | null
  commentCount: number
  createdAt: string
  updatedAt: string
}

export const DIFF_SIDES = ['left', 'right'] as const
/** The side of a diff a line is on, as on GitHub: `left` the base's version (old), `right` the head's (new). */
export type DiffSide = (typeof DIFF_SIDES)[number]

/** A comment on a local pull request: on the whole of it, or inline on one line of a file's diff. */
export interface LocalPullRequestComment {
  id: string
  /** Markdown. */
  body: string
  author: string
  /** The file an inline comment is on; null for a comment on the whole pull request. */
  path: string | null
  /** The line it is on, numbered as on its `side` (the old file's lines on the left, the new one's on the right). */
  line: number | null
  side: DiffSide | null
  createdAt: string
  updatedAt: string
}

export interface LocalPullRequestDetail extends LocalPullRequest {
  /** Oldest first. */
  comments: LocalPullRequestComment[]
  /**
   * Whether it can be merged cleanly as its branches are now; null unless it is open and both its branches are in the
   * local repository.
   */
  mergeability: LocalMergeability | null
}

/**
 * What is at a local repository path (`BoardSummary.localRepoPath`), for the board's settings
 * (GET /local-repository):
 * - `ready`: a git repository with a commit checked out, which the agent can clone and make worktrees of;
 * - `empty`: a git repository without commits yet. The board gives it an empty first commit when its settings are saved
 *   with this path, and the agent loop before it clones it (git can't check out a repository without one);
 * - `missing`: nothing there;
 * - `not_repository`: a folder that isn't a git repository of its own (it may be a folder inside one);
 * - `unusable`: a git repository the agent can't start from as it is, such as one on a new branch without commits
 *   while other branches have some, or one the board can't read.
 */
export type LocalRepositoryState = 'ready' | 'empty' | 'missing' | 'not_repository' | 'unusable'

export interface LocalRepositoryCheck {
  /** The path as given. */
  path: string
  /** Where the board looked: the path with `~/` expanded. */
  resolvedPath: string
  state: LocalRepositoryState
  /** The branch its HEAD is on; null when it isn't a repository or HEAD is detached. */
  branch: string | null
  /**
   * Whether POST /local-repository can create a repository there: the path is missing, or an empty folder. A folder
   * with files is left for people to make a repository of, committing what the agent should start from.
   */
  creatable: boolean
  /** Why the agent can't use it, when it is `missing`, `not_repository` or `unusable`. */
  problem: string | null
}

/** Whether an open local pull request's head branch merges into its base branch cleanly, as they are now. */
export interface LocalMergeability {
  baseSha: string
  headSha: string
  /** The files that conflict, which a rebase onto the base branch has to resolve; empty when it merges cleanly. */
  conflicts: string[]
}

/** A line of a diff hunk, with its number in the old file (unless added) and in the new one (unless deleted). */
export interface DiffLine {
  type: 'context' | 'add' | 'delete'
  oldLine: number | null
  newLine: number | null
  /** The line without its leading `+`, `-` or space. */
  text: string
}

export interface DiffHunk {
  /** The `@@ -1,4 +1,5 @@ ...` line. */
  header: string
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
  lines: DiffLine[]
}

export interface DiffFile {
  /** The file's path in the head; in the base for a deleted file. */
  path: string
  /** Its path in the base when it was renamed or copied; null otherwise. */
  oldPath: string | null
  status: 'added' | 'deleted' | 'modified' | 'renamed' | 'copied'
  /** Binary files have no hunks. */
  binary: boolean
  additions: number
  deletions: number
  hunks: DiffHunk[]
}

/** What a local pull request changes: `git diff base...head`, file by file. */
export interface LocalPullRequestDiff {
  /** The commits compared: where head branched off base, and head. */
  baseSha: string
  headSha: string
  files: DiffFile[]
  /** The files that conflict with the base branch (see `LocalMergeability`); empty unless it is open. */
  conflicts: string[]
}

/** A commit of a local pull request (`git log base..head`). */
export interface LocalCommit {
  sha: string
  author: string
  email: string
  /** ISO 8601, the author date. */
  date: string
  /** The message's first line, and the rest of it. */
  subject: string
  body: string
}

export const MERGE_METHODS = ['merge', 'squash', 'rebase'] as const
/** How GitHub merges a pull request: a merge commit, one squashed commit, or its commits rebased onto the base. */
export type MergeMethod = (typeof MERGE_METHODS)[number]

/** A pull request in the review column, in the order "merge all" merges them (`GET /boards/:id/merge-plan`). */
export interface MergePlanItem {
  ticketId: string
  ticketNumber: number
  ticketTitle: string
  url: string
  /** `owner/name` */
  repo: string
  number: number
  title: string | null
  /** Branch it merges into. */
  base: string | null
  /** Its own branch. */
  head: string | null
  /** Commit it merges; a run skips it if new commits arrive meanwhile. */
  headSha: string | null
  /** Tickets whose pull requests this one builds on (stacked on their branch or containing their commits). */
  after: string[]
  /** Other tickets in the plan whose pull requests change some of the same files. */
  overlaps: string[]
  /** Why it may not merge, e.g. required reviews or checks, though merging is still attempted. */
  warning: string | null
  /** Why it won't be merged at all (draft, conflicts, no longer open, unreadable). */
  skip: string | null
}

export interface MergePlan {
  items: MergePlanItem[]
  /** Merge methods every repository in the plan allows. */
  methods: MergeMethod[]
}

export type MergeStepStatus = 'pending' | 'merging' | 'merged' | 'skipped' | 'failed'

export interface MergeRunStep extends MergePlanItem {
  status: MergeStepStatus
  /** Why it was skipped or failed. */
  message: string | null
}

/** A "merge all" run: merges a board's reviewed pull requests one at a time, in plan order. */
export interface MergeRun {
  id: string
  boardId: string
  actor: string
  method: MergeMethod
  status: 'running' | 'finished'
  startedAt: string
  finishedAt: string | null
  steps: MergeRunStep[]
}

/** Screenshots and screen recordings, which the board shows inline. SVG is excluded because it can carry scripts. */
const MEDIA_ATTACHMENT_TYPES = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'video/mp4',
  'video/webm',
] as const
export type MediaAttachmentType = (typeof MEDIA_ATTACHMENT_TYPES)[number]
/** Any other file (archives, logs, PDFs...): stored as is and only ever served as a download. */
export const FILE_ATTACHMENT_TYPE = 'application/octet-stream'
export type AttachmentType = MediaAttachmentType | typeof FILE_ATTACHMENT_TYPE
export const isMediaAttachment = (type: string): type is MediaAttachmentType =>
  (MEDIA_ATTACHMENT_TYPES as readonly string[]).includes(type)
/** Largest attachment an agent (an `<agent>/<model>/<effort>` name, see `parseWorkerName`) can upload. */
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024
/** Largest attachment a person (any other `X-Actor`, e.g. `me` from the UI) can upload. */
const MAX_PERSON_ATTACHMENT_BYTES = 1024 * 1024 * 1024

/** Largest attachment `actor` can upload: agents are held to `MAX_ATTACHMENT_BYTES`, people get more. */
export const maxAttachmentBytes = (actor: string) =>
  parseWorkerName(actor) ? MAX_ATTACHMENT_BYTES : MAX_PERSON_ATTACHMENT_BYTES

/** The limit as people read it, e.g. `25 MB` or `1 GB`. */
export function formatAttachmentLimit(bytes: number) {
  const mb = bytes / 1024 / 1024
  return mb >= 1024 ? `${mb / 1024} GB` : `${mb} MB`
}

export interface Attachment {
  id: string
  ticketId: string
  filename: string
  contentType: AttachmentType
  size: number
  actor: string
  createdAt: string
  /**
   * Path on the server, e.g. `/api/attachments/abc`; usable in markdown as `![screenshot](/api/attachments/abc)`, or
   * `[logs.zip](/api/attachments/abc)` for a file that isn't an image.
   */
  url: string
}

export interface BoardSummary {
  id: string
  name: string
  description: string
  /** Column agents submit tickets to with a pull request (`POST /tickets/:id/review`). */
  reviewColumnId: string | null
  /** Column that only accepts tickets whose pull request is merged; merged tickets move here automatically. */
  doneColumnId: string | null
  /** GitHub repository (`owner/name`) the board's tickets are about. */
  githubRepo: string | null
  /**
   * Path of a git repository on the host (absolute, or starting with `~/`) the board works on instead of a GitHub
   * one. A board has one or the other: setting either clears the other.
   */
  localRepoPath: string | null
  /** Whether the host's agent supervisor runs an agent loop for this board (see scripts/agent-supervisor.sh). */
  agentEnabled: boolean
  /** Name of the board's agent (its controller); `claude` when not set. Its workers are named by `agentWorkerName`. */
  agentName: string | null
  /**
   * Model the agent runs Claude Code with: a Claude alias or full model name, or another model that an
   * Anthropic-compatible endpoint serves (see docs/agents.md); `opus` when not set.
   */
  agentModel: string | null
  /** Effort level the agent runs at; `medium` when not set. */
  agentEffort: AgentEffort | null
  /** How many runs the agent works at once, each on its own ticket in its own git worktree; 1 when not set. */
  agentConcurrency: number | null
  /** The most turns one run of the agent may take (claude's `--max-turns`); no limit when not set. */
  agentMaxTurns: number | null
  // The most GB of build output a checkout keeps between runs, 0 for no limit; the loop's MAX_BUILD_GB when null
  agentMaxBuildGb: number | null
  /**
   * How many more runs the agent can make at once that only fix merge conflicts (and answer whatever else is new on
   * those tickets), each in its own git worktree, beside `agentConcurrency`: the conflicts that merging one pull request
   * causes in the others are fixed side by side. 0 for none; 2 when not set.
   */
  agentConflictConcurrency: number | null
  /**
   * Model and effort level for runs started only to fix merge conflicts, whatever the ticket's own setting: such runs
   * merge the base branch and rarely need the ticket's model. Runs that also hand over human feedback keep the ticket's.
   * `sonnet` and `medium` when not set.
   */
  agentConflictModel: string | null
  agentConflictEffort: AgentEffort | null
  /** Model and effort level for runs started only to fix failing CI (and any merge conflicts); as for conflicts. */
  agentCiModel: string | null
  agentCiEffort: AgentEffort | null
  /** Whether the agent also takes tickets from the Backlog column once the Todo column has none left. */
  agentBacklog: boolean
  /**
   * Whether the agent's runs load every skill (the account's, plugins' and the repository's). Otherwise they only get
   * the ultrakanban skill, unless the repository has skills of its own.
   */
  agentAllSkills: boolean
  /**
   * Whether the agent runs Claude in a Docker container (see scripts/agent-loop/Dockerfile) instead of directly on the
   * machine. A ticket can override it with its own `agentDocker`.
   */
  agentDocker: boolean
  /**
   * Whether the server merges the review column's pull requests by itself once they are ready: open, not a draft,
   * no conflicts, every check passed and every checklist item of the ticket checked.
   */
  autoMerge: boolean
  /**
   * Whether auto-merge (and the ready-to-merge notification) goes ahead when the only failing checks failed because of
   * billing (see `isBillingFailure`), e.g. GitHub Actions jobs that weren't started for a spending limit. Pending checks
   * and any other failing check still hold a pull request back.
   */
  ignoreBillingFailures: boolean
  /**
   * Whether the server deletes a pull request's branch on GitHub once the pull request is merged, after moving the open
   * pull requests based on it to the merged one's base. Branches in forks, the default branch and branches that got
   * new commits after the merge are kept.
   */
  deleteMergedBranches: boolean
  /**
   * Days a ticket stays in the done column before it is archived: left out of the board (`GET /boards/:id`) unless
   * asked for, but still found by the ticket list and search. Never archived when not set.
   */
  archiveDoneDays: number | null
  /** Whether the board is archived once no agent ran on it for `ARCHIVE_BOARD_DAYS` (see `archived`); on by default. */
  autoArchive: boolean
  /**
   * Smallest size estimate (see `TICKET_SIZES`) at which the agent waits for a person to approve its plan before it
   * works a ticket, e.g. `L` holds only large tickets and `S` every one. Never waits when not set.
   */
  approvalSize: TicketSize | null
  /**
   * Where to send a message when a ticket needs a person (an agent asks a question, CI needs someone, a pull request
   * is ready to merge): an ntfy topic, a Discord webhook or any other webhook URL. Nothing is sent when not set.
   */
  notifyUrl: string | null
  /**
   * When someone last asked the board's agent loops to clear their checkouts' build output (`POST
   * /boards/:id/agent-cleanup`); each loop does it before its next run, or at once when idle. Null if never asked.
   */
  agentCleanupRequestedAt: string | null
  /**
   * Whether the board is archived, which only moves it out of the way in the board switcher: someone archived it (which
   * switches its agent off), or `autoArchive` is on and no agent ran on it for `ARCHIVE_BOARD_DAYS`, counted from its
   * last run, or from when it was created or last unarchived if that is later. Switching its agent on unarchives it;
   * an agent's run does only when it was archived for its age.
   */
  archived: boolean
  /** When an agent last ran on it, on a ticket or a plan (now, about, while one runs); null if none ever has. */
  lastAgentRunAt: string | null
  /** Agent runs going on now, on its tickets and plans. */
  runningCount: number
  /** Open tickets: all but those in the done column or the cancelled one (see `CANCELLED_COLUMN`). */
  ticketCount: number
  /**
   * Open tickets whose agent waits for a person: for approval of its plan, or for an answer to its latest comment.
   */
  waitingCount: number
  /** Tickets in the review column. */
  reviewCount: number
  /** Tickets in the Backlog column (see `BACKLOG_COLUMN`). */
  backlogCount: number
  createdAt: string
  updatedAt: string
}

export interface Column {
  id: string
  boardId: string
  name: string
  color: Color
  wipLimit: number | null
  position: number
}

export interface Tag {
  id: string
  boardId: string
  name: string
  color: Color
}

/**
 * A larger piece of work that groups tickets of a board (`epicId` on them), sub-tickets included. Agents never claim
 * it: it is done by itself once all its tickets are.
 */
export interface Epic {
  id: string
  boardId: string
  title: string
  /** Markdown. */
  description: string
  color: Color
  /**
   * Its tickets that are finished (in the done column or with a merged pull request) out of all of them, leaving out
   * cancelled ones.
   */
  progress: { done: number; total: number }
  /** Whether it has tickets and they are all finished. */
  done: boolean
  createdAt: string
  updatedAt: string
}

export const REPEAT_UNITS = ['minutes', 'hours', 'days', 'weeks', 'months'] as const
export type RepeatUnit = (typeof REPEAT_UNITS)[number]

/** Most units an interval can have, and most repeats after which a repeat can end. */
export const REPEAT_MAX = 365

export type RepeatSchedule =
  /** Counted from when the ticket entered the done column. */
  | { kind: 'interval'; every: number; unit: RepeatUnit }
  /** Five fields: minute, hour, day of month, month and day of week. */
  | { kind: 'cron'; expression: string }

/** After a number of repeats, or on a last day (YYYY-MM-DD, in the repeat's time zone). */
export type RepeatEnd = { after: number } | { on: string }

/**
 * A ticket's repeat setting: once it is in the board's done column and its time comes, the board sends it back to
 * `TODO_COLUMN` with a clean slate, for the agent to claim again.
 */
export interface Repeat {
  schedule: RepeatSchedule
  /** IANA name, e.g. `Europe/Berlin`. */
  timeZone: string
  /** When it stops repeating; null when it never does. The setting stays once it has ended. */
  end: RepeatEnd | null
  /** How many times the ticket was sent back since repeat was turned on. */
  runs: number
  /**
   * When it is sent back next: the first run after it entered the done column, or after its repeat was turned on or
   * rescheduled if that was later. Null outside the done column, and once the repeat has ended.
   */
  nextAt: string | null
}

export interface Ticket {
  id: string
  boardId: string
  /** Board-scoped, human friendly number (displayed as #12). */
  number: number
  columnId: string
  title: string
  /** Markdown. */
  description: string
  priority: Priority
  assignee: string | null
  /** ISO date (YYYY-MM-DD). */
  dueDate: string | null
  /** Effort level the board's agent works this ticket at; the board's `agentEffort` when not set. */
  agentEffort: AgentEffort | null
  /** Model the board's agent works this ticket with; the board's `agentModel` when not set. */
  agentModel: string | null
  /** Whether the board's agent works this ticket in a Docker container; the board's `agentDocker` when not set. */
  agentDocker: boolean | null
  /**
   * Whether the board's auto-merge leaves its pull request alone, so that a person merges it (its `autoMergeWait`
   * says so). Merging it by hand, or with "merge all", still works.
   */
  noAutoMerge: boolean
  /**
   * Whether the board's agent works this ticket with Claude Code's ultracode on: its runs orchestrate multi-agent
   * workflows for the work, which costs far more usage. Runs only to fix merge conflicts or failing CI never use it.
   */
  agentUltracode: boolean
  /** When it is sent back from the done column to be worked again; null when it doesn't repeat. */
  repeat: Repeat | null
  tagIds: string[]
  pullRequest: PullRequest | null
  position: number
  /** Incremented on every change; pass as `ifVersion` for optimistic concurrency. */
  version: number
  commentCount: number
  attachmentCount: number
  /** Tokens agents' runs used on it, added up over all of them. */
  usage: TicketUsage
  /** The agent run working the ticket right now, if any (see `AgentRun`). */
  run: AgentRun | null
  /**
   * When its agent started waiting on a person: set while the newest comment is from its assignee, or its assignee's
   * plan is newer than every comment and waits for approval, and it's worked (not in review or done; in review too
   * while it is stopped at a hardware limit, see `limitStop`). Comments and plans from before a repeating ticket was last sent back don't count.
   */
  waitingSince: string | null
  /**
   * The hardware limit its agent's runs were stopped at, while it waits for a person because of that (also in the
   * review column): any comment from a person restarts it. Null otherwise.
   */
  limitStop: LimitStop | null
  /** The size its agent estimated it at in its latest plan (`POST /tickets/:id/plan`); null before it posted one. */
  estimate: TicketSize | null
  /** Whether its agent's plan waits for approval or has it (see `Approval`); null when it doesn't need any. */
  approval: Approval | null
  /** When the ticket entered its current column. */
  movedAt: string
  /**
   * Whether it is archived: it has been in the board's done column for longer than the board's `archiveDoneDays`
   * (counted from when it was unarchived, if it was), or was archived, on its own (`POST /tickets/:id/archive`) or with
   * the rest of its column (`POST /columns/:id/archive`), and hasn't been moved or unarchived since.
   */
  archived: boolean
  /**
   * Why the board's auto-merge hasn't merged its pull request yet (see `AutoMergeWait`): only while the board has
   * auto-merge on, the ticket is in the review column and its pull request is open. Null when it is ready, and merges
   * at auto-merge's next round.
   */
  autoMergeWait: AutoMergeWait | null
  /** The ticket this one is a sub-ticket of; null when it isn't one. */
  parentId: string | null
  /**
   * Its sub-tickets that are finished (in the done column or with a merged pull request) out of all of them, leaving
   * out cancelled ones. Null when it has none. It waits for them: claim-next skips it until they are all finished.
   */
  subtickets: { done: number; total: number } | null
  /** The epic it belongs to; null when it is in none. */
  epicId: string | null
  createdAt: string
  updatedAt: string
}

/**
 * A ticket as `?compact=true` lists it: what an agent needs to pick a ticket and see where it stands, without its
 * description, usage or run. Fetch the ticket itself for the rest.
 */
export type CompactTicket = Pick<
  Ticket,
  | 'id'
  | 'number'
  | 'columnId'
  | 'title'
  | 'priority'
  | 'assignee'
  | 'tagIds'
  | 'epicId'
  | 'parentId'
  | 'version'
  | 'estimate'
  | 'approval'
  | 'waitingSince'
  | 'archived'
  | 'subtickets'
  | 'commentCount'
  | 'agentModel'
  | 'agentEffort'
> & { pullRequest: Pick<PullRequest, 'url' | 'repo' | 'number' | 'state' | 'checks' | 'conflicts'> | null }

/**
 * Why the board's auto-merge (`BoardSummary.autoMerge`) isn't merging a ticket's pull request yet, as its latest round
 * found: what keeps it from being ready, or that merging it failed. Auto-merge looks again every minute.
 */
export interface AutoMergeWait {
  /**
   * For people, e.g. "Waiting for checks", "2 checklist items unchecked", "Waits for #41 to merge first", "Branch
   * protection needs an approving review", "Merge conflicts", or "Merging failed: …" with GitHub's answer.
   */
  reason: string
  /**
   * Whether auto-merge tried to merge it and failed (GitHub turned the merge down, or auto-merge itself couldn't run),
   * rather than it not being ready. It is tried again each round, and stays failed until it merges or something else
   * keeps it waiting, so a merge that keeps failing shows.
   */
  failed: boolean
  /** Since when this has been the reason. */
  since: string
}

/** A ticket's token usage added up over all the agent runs on it. */
export interface TicketUsage {
  runs: number
  /** Input, output and cache tokens together (see `totalTokens`). */
  tokens: number
  /** Estimated cost in US dollars of the runs that reported one; `null` when none did. */
  costUsd: number | null
}

/** A finished or abandoned ticket like the one a suggestion is for (see `AgentSettingStats`). */
export interface SimilarTicket {
  id: string
  number: number
  title: string
  /** How alike it is, from 0 to 1: shared tags and title words, and a similar number of checklist steps. */
  similarity: number
  /** Whether it was finished (done column or merged pull request) rather than cancelled or closed unmerged. */
  finished: boolean
  /** Its runs' cost in US dollars; null when none reported one. */
  costUsd: number | null
  tokens: number
}

/** How tickets like a new one went at one model and effort (`GET /boards/:id/agent-suggestion`). */
export interface AgentSettingStats {
  model: string
  effort: AgentEffort
  /** How many similar tickets were worked at it, and how many of them were finished. */
  tickets: number
  finished: number
  /** The share of them that was finished, weighted by similarity: from 0 to 1. */
  successRate: number
  /** Cost per ticket in US dollars, averaged by similarity over those that reported one; null when none did. */
  costUsd: number | null
  /**
   * Cost per finished ticket: `costUsd` over `successRate`, as each finished ticket also pays for the ones given up on.
   * Null when none reported a cost or none was finished. Settings are compared by it when all of them have a `costUsd`.
   */
  costPerFinishedUsd: number | null
  /** Tokens per ticket, averaged by similarity. */
  tokens: number
  /** Tokens per ticket weighted by kind (see `TOKEN_WEIGHTS`), averaged by similarity. */
  weightedTokens: number
  /**
   * Weighted tokens per finished ticket, `weightedTokens` over `successRate`; null when none was finished. Settings are
   * compared by it when any of them has no `costUsd`.
   */
  weightedTokensPerFinished: number | null
  /** Those tickets, most similar first (at most 5). */
  similar: SimilarTicket[]
}

/**
 * How every decided ticket went at one model and effort, the one that did most of its work (`Overview.settings`). The
 * same figures as `AgentSettingStats`, with every ticket counting fully rather than by similarity.
 */
export type SettingReport = Omit<AgentSettingStats, 'similar'>

/**
 * The model and effort to work a new ticket at, from how similar tickets went (`GET /boards/:id/agent-suggestion`):
 * the cheapest setting whose success rate is close to the best one. Null when no similar ticket was ever finished.
 */
export interface AgentSuggestion {
  suggestion: AgentSettingStats | null
  /** Every setting similar tickets were worked at, the suggestion first, then by success rate and cost. */
  options: AgentSettingStats[]
  /** How the board's routing sources compare, so the suggestion can be weighed against the default. */
  routing: RoutingComparison
}

/**
 * An agent run working a ticket, as its heartbeats (`POST /tickets/:id/heartbeat`) tell. It ends when the agent says
 * so (`DELETE /tickets/:id/heartbeat`) or after `AGENT_IDLE_MINUTES` without a heartbeat.
 */
export interface AgentRun {
  /** When the run's first heartbeat came. */
  startedAt: string
  /** Its latest heartbeat. */
  seenAt: string
  /** What the run is doing, as its agent last said, e.g. "Answering review feedback". */
  step: string | null
  /**
   * Tokens the run has used so far (input, output and cache, subagents included), as its agent last said; null until
   * it does.
   */
  tokens: number | null
  /**
   * When someone asked for the run to stop (`POST /tickets/:id/stop`) and who, until it ends: the agent loop stops it
   * at its next check of the ticket, keeping its session and work, and resumes it once there is new feedback. Null
   * while nobody has.
   */
  stopRequested: { at: string; by: string } | null
}

/**
 * The run working a ticket with the tool calls it has made so far (`GET /tickets/:id/run`), as its heartbeats tell,
 * so people can follow what it does while it goes on rather than once its record (see `RunRecord`) comes in at its
 * end. Like a record's, its steps hold at most `RUN_MAX_STEPS`: the first and last ones of a longer run.
 */
export interface LiveRun extends AgentRun {
  /** Its tool calls so far, in order (not its subagents'); empty until its agent sends them. */
  steps: RunStep[]
  /** How many steps were left out between `steps[after - 1]` and `steps[after]`; null when none were. */
  omittedSteps: { after: number; count: number } | null
}

export interface BoardDetail {
  board: BoardSummary
  columns: Column[]
  tags: Tag[]
  /** Oldest first. */
  epics: Epic[]
  /** `CompactTicket`s instead with `?compact=true`. */
  tickets: Ticket[]
  /** Archived tickets left out of `tickets`; 0 when they were asked for. */
  archivedCount: number
}

/**
 * Where a plan is (see `Plan`): `drafting` until its agent posts the first revision, `review` while it waits for a
 * person, `revising` once they sent feedback and until the agent posts the next revision, `applied` once approved
 * (its tickets, epics and tags were created), `discarded` when dropped.
 */
export const PLAN_STATUSES = ['drafting', 'review', 'revising', 'applied', 'discarded'] as const
export type PlanStatus = (typeof PLAN_STATUSES)[number]

/** Statuses in which a plan waits for its agent: there is a revision to write. */
export const PLAN_AGENT_STATUSES = ['drafting', 'revising'] as const satisfies readonly PlanStatus[]

/**
 * How finely a plan splits the work: `coarse` into a few large tickets, `balanced` into tickets a run can finish in one
 * go, `fine` into many small, independent ones that several runs can work side by side.
 */
export const PLAN_GRANULARITIES = ['coarse', 'balanced', 'fine'] as const
export type PlanGranularity = (typeof PLAN_GRANULARITIES)[number]

export const PLAN_GRANULARITY_LABELS: Record<PlanGranularity, { label: string; hint: string }> = {
  coarse: { label: 'Few large tickets', hint: 'A handful of big pieces of work' },
  balanced: { label: 'Balanced', hint: 'Tickets one agent run can finish' },
  fine: { label: 'Many small tickets', hint: 'Small, independent steps that can run in parallel' },
}

/** The effort a plan's runs work at when the plan doesn't set one: planning is worth thinking hard about. */
export const PLAN_DEFAULT_EFFORT: AgentEffort = 'high'
/** Failed runs in a row after which a plan waits for a person to retry it (`POST /plans/:id/retry`) or send feedback. */
export const PLAN_MAX_ATTEMPTS = 3
/** Most tickets one plan can propose. */
export const PLAN_MAX_TICKETS = 100

/** An epic a plan proposes. Approving it reuses the board's epic of the same title, if there is one. */
export interface PlanEpic {
  /** Its key in the plan, e.g. `E1`, that tickets name it by. */
  key: string
  title: string
  /** Markdown. */
  description: string
  color: Color | null
}

/** A tag a plan proposes, for its color; tickets can also name tags that are neither here nor on the board. */
export interface PlanTag {
  name: string
  color: Color | null
}

/** A ticket a plan proposes. */
export interface PlanTicket {
  /** Its key in the plan, e.g. `T1`, that other tickets name it by. */
  key: string
  title: string
  /** Markdown, with a `- [ ]` checklist of its steps. */
  description: string
  priority: Priority
  /** Tag names: the board's, or new ones (created on approval). */
  tags: string[]
  /** The key of one of the plan's epics, or the title of one of the board's; null for none. */
  epic: string | null
  /** The key of another of the plan's tickets it is a sub-ticket of; null for none. */
  parent: string | null
  /**
   * What it waits for: keys of the plan's other tickets, or `#12` for tickets already on the board. Approval writes them
   * into its description as `Blocked by #…`, which the agent honors (it doesn't claim a ticket before its blockers).
   */
  blockedBy: string[]
  /** How big it is, as an agent would estimate it in its plan (see `TICKET_SIZES`); null when not said. */
  estimate: TicketSize | null
  /** The model and effort the board's agent should work it at; null follows the board. */
  agentModel: string | null
  agentEffort: AgentEffort | null
  /**
   * When it repeats, as `repeat` is set on a ticket (without a `timeZone`, the server's applies); null or left out (as
   * in revisions stored before plans had it) when it doesn't.
   */
  repeat?: (Pick<Repeat, 'schedule'> & Partial<Pick<Repeat, 'timeZone' | 'end'>>) | null
}

/** What approving a plan creates: the structured part of a revision, which its markdown body explains. */
export interface PlanProposal {
  epics: PlanEpic[]
  tags: PlanTag[]
  tickets: PlanTicket[]
  /** What the agent needs a person to decide, shown above the plan until it is approved. */
  questions: string[]
}

/** One version of a plan, written by its agent (or by hand through the API). */
export interface PlanRevision {
  /** 1 for the first draft, then 2, 3… */
  number: number
  author: string
  /** Markdown: the plan as people read it, which comments anchor to by line. */
  body: string
  proposal: PlanProposal
  /** What changed since the revision before, and why; empty for the first. */
  summary: string
  createdAt: string
}

/** Where in a revision's markdown body a comment is: its lines (1-based, both included) and the text it quotes. */
export interface PlanAnchor {
  startLine: number
  endLine: number
  quote: string
}

/** A comment on a plan: on the whole of it, on lines of a revision's body, or on one of its proposed tickets or epics. */
export interface PlanComment {
  id: string
  planId: string
  /** The revision it was made on; null when made before the first one. */
  revision: number | null
  /** The comment it replies to; null for one that starts a thread. */
  parentId: string | null
  author: string
  /** Markdown. */
  body: string
  /** Where in the revision's body it is; null for a comment on the whole plan or on an item. */
  anchor: PlanAnchor | null
  /** The key of the proposed ticket or epic it is about (`T3`, `E1`); null otherwise. */
  itemKey: string | null
  /**
   * A draft that only its author sees, until they send their feedback (`POST /plans/:id/feedback`): like a pull
   * request review, so the agent gets all of it at once rather than starting over at every comment.
   */
  pending: boolean
  /** When it was sent: null while pending. */
  submittedAt: string | null
  resolved: boolean
  resolvedBy: string | null
  createdAt: string
  updatedAt: string
}

/** The agent run working on a plan, as its heartbeats tell (see `AgentRun` for tickets). */
export interface PlanRun {
  agent: string
  startedAt: string
  seenAt: string
  /** What the run is doing, as its agent last said. */
  step: string | null
  tokens: number | null
  stopRequested: { at: string; by: string } | null
}

/**
 * A plan: a goal a person wants done, which the board's agent turns into a proposal of epics, tags and tickets (with
 * their blockers and sub-tickets), revised with the person in rounds of comments until they approve it. Until then it
 * changes nothing on the board; approving it creates everything it proposes at once (`POST /plans/:id/approve`).
 */
export interface Plan {
  id: string
  boardId: string
  /** Board-scoped number, shown as P3. */
  number: number
  title: string
  /** Markdown: what the person wants, as they wrote it. */
  goal: string
  status: PlanStatus
  granularity: PlanGranularity
  /** The column approved tickets go to; null for the board's first column. */
  targetColumnId: string | null
  /** The model and effort its runs work at; null for the board's model and `PLAN_DEFAULT_EFFORT`. */
  agentModel: string | null
  agentEffort: AgentEffort | null
  createdBy: string
  /** Its latest revision's number; 0 before the first. */
  revision: number
  /** What its latest revision proposes, counted; null before the first. */
  counts: { epics: number; tags: number; tickets: number; questions: number } | null
  /** Threads (comments that start one) that are sent and not resolved. */
  openThreads: number
  /** The run working on it now; null while none is. */
  run: PlanRun | null
  /** Failed runs in a row since its last revision or retry; at `PLAN_MAX_ATTEMPTS` it waits for a person. */
  failures: number
  /** Why its last run failed; null when it didn't. */
  lastError: string | null
  approvedBy: string | null
  approvedAt: string | null
  /** The tickets approving it created that are finished, out of those still on the board; null until approved. */
  progress: { done: number; total: number } | null
  usage: TicketUsage
  createdAt: string
  updatedAt: string
}

/** A ticket approving a plan created, by its key in the plan. */
export interface PlanCreatedTicket {
  key: string
  /** Null once the ticket is deleted. */
  ticketId: string | null
  number: number | null
}

export interface PlanDetail extends Plan {
  /** Oldest first. */
  revisions: PlanRevision[]
  /** Oldest first; others' pending comments are left out. */
  comments: PlanComment[]
  /**
   * The feedback the next revision answers: comments sent since the latest revision (or since the plan was created),
   * other than by its agent. What a drafting run reads first.
   */
  feedback: PlanComment[]
  /** The tickets approval created; empty until approved. */
  tickets: PlanCreatedTicket[]
}

export type Activity =
  | ActivityBase<'created', { column: string }>
  | ActivityBase<'updated', { fields: string[] }>
  | ActivityBase<'checked', { item: string; checked: boolean }>
  | ActivityBase<'moved', { from: string; to: string }>
  | ActivityBase<'claimed', { assignee: string }>
  | ActivityBase<'released', { assignee: string }>
  /** A repeating ticket was sent back to be worked again, by `schedule` or a person; `run` is `Repeat.runs` since. */
  | ActivityBase<'repeated', { run: number }>
  /**
   * Archived in `column`: with the rest of it (`POST /columns/:id/archive`), or on its own when `single`
   * (`POST /tickets/:id/archive`, or the bulk update).
   */
  | ActivityBase<'archived', { column: string; single?: true }>
  | ActivityBase<'unarchived', { column: string }>
  /** `pullRequestComment`: the URL of the same comment posted on the pull request. */
  | ActivityBase<'comment', { body: string; pullRequestComment?: string }>
  | ActivityBase<'plan', { body: string; estimate: TicketSize; held: boolean }>
  | ActivityBase<'approved', { estimate: TicketSize | null }>
  /** Someone asked the agent run working the ticket to stop (`POST /tickets/:id/stop`); `step` is what it was doing. */
  | ActivityBase<'stopped', { step: string | null }>
  /** An agent run hit a hardware limit (`POST /tickets/:id/limit-hits`); `stop`: the run was stopped for it. */
  | ActivityBase<'limit_hit', Pick<LimitHit, 'limit' | 'scope' | 'value' | 'process'> & { stop: boolean }>
  | ActivityBase<'attachment', { attachmentId: string; filename: string; contentType: AttachmentType }>
  | ActivityBase<'pull_request', { url: string; event: 'linked' | 'unlinked' | Exclude<PullRequestState, 'unknown'> }>

export type ActivityType = Activity['type']

export const ACTIVITY_TYPES = [
  'created',
  'updated',
  'checked',
  'moved',
  'claimed',
  'released',
  'archived',
  'repeated',
  'unarchived',
  'comment',
  'plan',
  'approved',
  'stopped',
  'limit_hit',
  'attachment',
  'pull_request',
] as const satisfies readonly ActivityType[]

/** Tokens an agent used, split the way Claude reports them. */
export interface TokenCounts {
  /** Uncached input. */
  inputTokens: number
  outputTokens: number
  /** Input read from the prompt cache. */
  cacheReadTokens: number
  /** Input written to the prompt cache. */
  cacheWriteTokens: number
}

export const totalTokens = (counts: TokenCounts) =>
  counts.inputTokens + counts.outputTokens + counts.cacheReadTokens + counts.cacheWriteTokens

/** Tokens one model used within an agent run. */
export interface ModelUsage extends TokenCounts {
  /** As the agent reported it, e.g. `claude-opus-5-5`. */
  model: string
  costUsd: number | null
}

/** Tokens one agent run used on a ticket (`POST /tickets/:id/usage`) or a board (`POST /boards/:id/usage`). */
export interface TokenUsage extends TokenCounts {
  id: number
  boardId: string
  /** `null` for runs that weren't on a ticket. */
  ticketId: string | null
  agent: string
  /** Estimated cost in US dollars, when the agent reports one: billed, not estimated, for a run on the API key. */
  costUsd: number | null
  /** Whether the run went on the agents' API key (see `AgentApiKey`) rather than the Claude plan. */
  apiKey: boolean
  /** How long the run took. */
  durationMs: number | null
  /** The run's tokens split by the models that used them, most first; empty when the agent didn't report that. */
  models: ModelUsage[]
  /**
   * Where the model and effort the run worked at came from (see `RunRouting`); null for runs that weren't on a ticket,
   * or whose `<agent>/<model>/<effort>` matches no source's pick.
   */
  routing: RunRouting | null
  createdAt: string
}

/**
 * Where the model and effort a ticket is worked at come from: the ticket's own (`agentModel`/`agentEffort`) or the
 * board's default. `history` is the similar-tickets suggestion (`GET /boards/:id/agent-suggestion`): it never routes a
 * ticket by itself, but is compared with the default (see `RoutingComparison`).
 */
export const ROUTING_SOURCES = ['ticket', 'history', 'default'] as const
export type RoutingSource = (typeof ROUTING_SOURCES)[number]

/** How an agent run on a ticket was routed, recorded with its usage. */
export interface RunRouting {
  source: RoutingSource
}

/**
 * How much each kind of token counts when runs that reported no cost are compared by their tokens: about what Claude
 * charges for each relative to uncached input. Cache reads are cheap but make up most of a run's raw total.
 */
export const TOKEN_WEIGHTS = { inputTokens: 1, outputTokens: 5, cacheReadTokens: 0.1, cacheWriteTokens: 1.25 } as const

/**
 * What Opus lists per million uncached input tokens, in US dollars; the other kinds cost `TOKEN_WEIGHTS` times that.
 * The overview's savings price tokens at what Opus runs reported they cost, and at this when none did.
 */
export const OPUS_INPUT_USD_PER_MILLION = 5

/** A run's tokens weighted by kind (see `TOKEN_WEIGHTS`), in uncached-input tokens. */
export const weightedTokens = (counts: TokenCounts) =>
  counts.inputTokens * TOKEN_WEIGHTS.inputTokens +
  counts.outputTokens * TOKEN_WEIGHTS.outputTokens +
  counts.cacheReadTokens * TOKEN_WEIGHTS.cacheReadTokens +
  counts.cacheWriteTokens * TOKEN_WEIGHTS.cacheWriteTokens

/** The routing sources compared by cost per finished ticket (see `RoutingComparison`). */
export type RoutedSource = Exclude<RoutingSource, 'ticket'>

/**
 * A routing comparison names the cheapest source only once every source compared has at least this many finished
 * tickets: fewer say more about the tickets than about the source.
 */
export const ROUTING_MIN_FINISHED = 10
/**
 * A ticket worked at another setting than a source picked counts at the board's average for the pick: only once the
 * board has decided at least this many tickets at it.
 */
export const ROUTING_MIN_SETTING_TICKETS = 3
/**
 * A setting is suggested (`GET /boards/:id/agent-suggestion`) only once at least this many similar decided tickets were
 * worked at it: one says more about that ticket than about the setting.
 */
export const SUGGESTION_MIN_TICKETS = 2
/** The history suggestion is compared as a routing source only when built on at least this many similar tickets. */
export const HISTORY_MIN_TICKETS = 3

/** How the tickets would have gone had one routing source picked every one of their settings. */
export interface RoutingSourceStats {
  source: RoutedSource
  /** Decided tickets (finished or given up on) counted. */
  tickets: number
  /**
   * Tickets the source picked a setting for itself, counted or `unmeasured`; for the rest it fell back to the
   * default (its suggestion was built on too few tickets).
   */
  picked: number
  /**
   * Of those, how many were worked at the setting it picked, so count as they went. The rest count at the board's
   * average for the pick: its cost per ticket and its success rate.
   */
  worked: number
  /** Tickets left out: the source picked a setting the board hasn't decided `ROUTING_MIN_SETTING_TICKETS` at yet. */
  unmeasured: number
  /** Finished tickets; those counted at the board's average count by its success rate, so this may be fractional. */
  finished: number
  /** `finished` out of `tickets`, from 0 to 1; null when no ticket counted. */
  successRate: number | null
  /** Cost of the counted tickets' runs in US dollars; null unless every one of them reported a cost. */
  costUsd: number | null
  /** Their tokens, weighted by kind (see `weightedTokens`). */
  weightedTokens: number
  /** Cost per finished ticket (cost divided by success rate), in the comparison's `unit`; null with none finished. */
  costPerFinished: number | null
}

/**
 * Cost per finished ticket of each routing source on tickets claimed since routing was recorded, so a board can see
 * whether the history suggestion picks better settings than the default.
 */
export interface RoutingComparison {
  /** `usd` when every compared source has a cost in US dollars, else `tokens` (weighted by kind). */
  unit: 'usd' | 'tokens'
  /** Every source that picked at least one ticket, and the default; cheapest per finished ticket first. */
  sources: RoutingSourceStats[]
  /**
   * The source with the lowest cost per finished ticket, once at least two are compared and each has
   * `ROUTING_MIN_FINISHED` finished tickets; null until then.
   */
  verdict: RoutedSource | null
}

export const RUN_OUTCOMES = [
  'finished',
  'failed',
  'timed_out',
  'killed',
  'stopped',
  'stop_requested',
  'loop_stopped',
  'usage_limit',
] as const
/**
 * How an agent run ended: `finished` (the agent exited successfully), `failed` (it exited with an error), `timed_out`
 * (it ran longer than the agent loop's TICKET_TIMEOUT), `killed` (by a signal, most likely the kernel's for running out
 * of memory), `stopped` (the loop stopped it because someone took the ticket away from the agent), `stop_requested`
 * (the loop stopped it because someone asked, see `AgentRun.stopRequested`, and resumes it once there is new feedback),
 * `loop_stopped` (the loop itself was stopped, e.g. restarted, and its next run on the ticket resumes it) or
 * `usage_limit` (the account ran out of Claude usage, so the loop waits for it to reset and then resumes the run).
 */
export type RunOutcome = (typeof RUN_OUTCOMES)[number]

/** Longest final message a run record keeps (see `RunRecord`); longer ones are clipped. */
export const RUN_MESSAGE_MAX = 4000
/** Most steps a run record holds (see `RunRecord`): a long run keeps its first and last ones. */
export const RUN_MAX_STEPS = 150
/** Run records kept per ticket: older ones are deleted as new ones arrive. */
export const RUN_RECORDS_KEPT = 50

/** One tool call of an agent run, condensed for people to skim (see `RunRecord`). */
export interface RunStep {
  /** The tool's name, e.g. `Bash`, `Edit` or `mcp__github__create_pull_request`. */
  tool: string
  /** What it was called on: a command's first line, a file's path, a search pattern. Empty when nothing fits. */
  summary: string
  /** Whether the tool reported an error, e.g. a command that failed or an edit that didn't apply. */
  error: boolean
}

/**
 * What one agent run on a ticket did and how it ended (`POST /tickets/:id/runs`), so people can see what an agent did
 * and why it is stuck without reading the agent loop's logs. The loop reports every run it starts, finished or not,
 * even when the run printed no result (it timed out or was killed).
 */
export interface RunRecord {
  id: number
  ticketId: string
  /** Who ran, e.g. `claude/opus/high`. */
  agent: string
  outcome: RunOutcome
  /** The agent process's exit status; null when the agent doesn't say. */
  exitCode: number | null
  /** How long the run took, start to end. */
  durationMs: number | null
  /** How many turns (responses of the model) the run took. */
  turns: number | null
  /** Tokens the run used (input, output and cache, see `totalTokens`), when the agent reports them. */
  tokens: number | null
  /** Estimated cost in US dollars, when the agent reports one: billed, not estimated, for a run on the API key. */
  costUsd: number | null
  /** Whether the run went on the agents' API key (see `AgentApiKey`) rather than the Claude plan. */
  apiKey: boolean
  /**
   * The run's final message (Markdown), or what it last said or printed when it ended without one; at most
   * `RUN_MESSAGE_MAX` characters. Empty when there was nothing.
   */
  message: string
  /** Its tool calls in order (not its subagents'), at most `RUN_MAX_STEPS`. */
  steps: RunStep[]
  /**
   * Tool calls left out of a long run to keep the record small: `count` of them, which came between `steps[after - 1]`
   * and `steps[after]`. Null when none were.
   */
  omittedSteps: { after: number; count: number } | null
  /** When the run was reported, as it ended. */
  createdAt: string
}

/** Token counts added up over several runs. */
export interface UsageCounts extends TokenCounts {
  /**
   * Estimated cost in US dollars of the runs that reported one; null when none did, e.g. an agent on a local model or
   * one that doesn't know its cost.
   */
  costUsd: number | null
  runs: number
}

/** Token usage added up over several runs, in all and per model. */
export interface UsageTotals extends UsageCounts {
  /** By model name; a run that used several models counts as a run of each. */
  models: Record<string, UsageCounts>
}

const noCounts = (): UsageCounts => ({
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd: null,
  runs: 0,
})

export const noUsage = (): UsageTotals => ({ ...noCounts(), models: {} })

function addCounts(totals: UsageCounts, counts: TokenCounts & { costUsd: number | null }, runs: number) {
  totals.inputTokens += counts.inputTokens
  totals.outputTokens += counts.outputTokens
  totals.cacheReadTokens += counts.cacheReadTokens
  totals.cacheWriteTokens += counts.cacheWriteTokens
  if (counts.costUsd !== null) totals.costUsd = (totals.costUsd ?? 0) + counts.costUsd
  totals.runs += runs
}

/** Adds a run's usage to `totals` and returns them. */
export function addUsage(totals: UsageTotals, run: TokenCounts & { costUsd: number | null; models: ModelUsage[] }) {
  addCounts(totals, run, 1)
  for (const model of run.models) addCounts((totals.models[model.model] ??= noCounts()), model, 1)
  return totals
}

/** Adds `more` totals to `totals` and returns them. */
export function mergeUsage(totals: UsageTotals, more: UsageTotals) {
  addCounts(totals, more, more.runs)
  for (const [model, counts] of Object.entries(more.models)) {
    addCounts((totals.models[model] ??= noCounts()), counts, counts.runs)
  }
  return totals
}

/** Stands for the model of runs that didn't report theirs and don't have it in their agent's name. */
export const UNKNOWN_MODEL = 'unknown'

interface ActivityBase<T extends string, D> {
  id: number
  ticketId: string
  actor: string
  type: T
  data: D
  createdAt: string
}

export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown }
}

/** Server-sent event emitted on `/api/events` whenever a board changes. */
export interface BoardChangeEvent {
  boardId: string
}

/** Day ranges `GET /api/overview` accepts. */
export const OVERVIEW_RANGES = [7, 14, 30] as const
export type OverviewRange = (typeof OVERVIEW_RANGES)[number]

/**
 * `working` while a ticket is assigned and outside the board's review and done columns, `review` while it waits
 * in the review column.
 */
export type WorkState = 'working' | 'review'

export interface OverviewTicket {
  id: string
  boardId: string
  boardName: string
  number: number
  title: string
  column: string
  state: WorkState
  /** When the ticket entered its current state. */
  since: string
  /** When its agent started waiting on an answer or approval (see `Ticket.waitingSince`). */
  waitingSince: string | null
  /** Whether its agent's plan waits for approval or has it (see `Ticket.approval`). */
  approval: Approval | null
  pullRequest: Pick<PullRequest, 'url' | 'state'> | null
}

/** A plan that waits for a person to review it: to send feedback or approve it. */
export interface OverviewPlan {
  id: string
  boardId: string
  boardName: string
  /** Board-scoped number, shown as P3. */
  number: number
  title: string
  /** Who wrote its latest revision. */
  agent: string
  /** When its latest revision was posted. */
  since: string
  /** How many questions its latest revision asks. */
  questions: number
}

export interface OverviewAgent {
  name: string
  /** `working` if any of its tickets is being worked, `review` if all of them wait for review, else `idle`. */
  status: WorkState | 'idle'
  /** Assigned tickets that aren't done, working ones first. */
  tickets: OverviewTicket[]
  /** Time spent working tickets within the range, in milliseconds (ongoing work counts up to `generatedAt`). */
  workedMs: number
  /** Tickets that reached the done column while assigned to it, within the range. */
  completed: number
  /** Activity entries it authored within the range. */
  actions: number
  lastActiveAt: string | null
  /** Boards whose host agent runs under this name. */
  agentOf: string[]
  /** Tokens its runs used within the range. */
  usage: UsageTotals
}

export interface OverviewBoard {
  id: string
  name: string
  agentEnabled: boolean
  agentName: string | null
  /** Tickets outside the done column. */
  open: number
  working: number
  review: number
  /** Tickets that reached the done column within the range. */
  completed: number
  /** Activity entries within the range. */
  events: number
  /** Tokens agents used on its tickets within the range. */
  tokens: number
  /** Estimated cost in US dollars of those runs, of the ones that reported one; null when none did. */
  costUsd: number | null
  lastActivityAt: string | null
  disk: BoardDiskUsage
}

/** Disk space a board's agent takes where the agents run, in bytes, as the agent supervisor last measured it. */
export interface AgentDiskUsage {
  /** The board's clone. */
  repo: number
  /** The git worktrees of its parallel runs. */
  worktrees: number
  /** The rest: the agent loop's state and the runs' scratch files. */
  state: number
  measuredAt: string
}

/** Disk space a board takes, in bytes. */
export interface BoardDiskUsage {
  /** Its tickets' attachments, on the board's server. */
  attachments: number
  /** Its agent's folder where the agents run; null if the agent supervisor hasn't measured one. */
  agent: AgentDiskUsage | null
}

/** A number of attachments and the bytes they take. */
export interface AttachmentBytes {
  count: number
  bytes: number
}

/** A ticket's attachments, in a board's disk usage. */
export interface TicketAttachmentBytes extends AttachmentBytes {
  ticketId: string
  number: number
  title: string
  /** Whether the ticket is finished: in the done column or the Cancelled one. */
  finished: boolean
}

/** What a board's disk space is made of (`GET /boards/:id/disk-usage`), in bytes. */
export interface BoardDiskBreakdown {
  attachments: {
    /** Screenshots: PNG, JPEG, GIF and WebP. */
    images: AttachmentBytes
    /** Screen recordings: MP4 and WebM. */
    videos: AttachmentBytes
    /** Any other file: archives, logs, documents. */
    files: AttachmentBytes
    /** Those of finished tickets (in the done or Cancelled column), which `POST /boards/:id/attachments/cleanup` deletes. */
    finished: AttachmentBytes
    /** The tickets whose attachments take the most space, largest first (at most `DISK_USAGE_TICKETS`). */
    tickets: TicketAttachmentBytes[]
  }
  /** The board's agent folder where the agents run; null if the agent supervisor hasn't measured one. */
  agent: AgentDiskUsage | null
}

/** How many of the largest tickets a board's disk usage lists. */
export const DISK_USAGE_TICKETS = 10

/** What `POST /boards/:id/attachments/cleanup` deleted. */
export type AttachmentCleanup = AttachmentBytes

/** How an activity entry counts in the overview's timeline. */
export type OverviewEventKind = 'created' | 'completed' | 'comment' | 'update'

interface OverviewEvent {
  at: string
  kind: OverviewEventKind
  actor: string
  boardId: string
}

/** A stretch of time an agent spent working a ticket, clipped to the range; `end` is null while ongoing. */
export interface WorkSession {
  agent: string
  ticketId: string
  boardId: string
  start: string
  end: string | null
}

/** A ticket reaching the done column within the range. */
export interface OverviewCompletion {
  ticketId: string
  boardId: string
  at: string
  /** From when work on it started (it was first assigned outside the review and done columns) to done. */
  cycleMs: number | null
  /** From when it last entered the review column to done, if it went straight from review to done. */
  reviewMs: number | null
  /** Estimated cost in US dollars of all the agent runs on the ticket, whenever they ran; null when none reported one. */
  costUsd: number | null
}

/** An agent run's token usage within the range. */
export interface OverviewUsage extends TokenCounts {
  at: string
  agent: string
  /** `null` for runs that weren't on a ticket. */
  ticketId: string | null
  boardId: string
  costUsd: number | null
  /** Whether the run went on the agents' API key, its cost billed rather than estimated (see `AgentApiKey`). */
  apiKey: boolean
  /**
   * Split by model. Runs that didn't report it count as a run of the model in the agent's name (see `workerModel`),
   * or of `UNKNOWN_MODEL`.
   */
  models: ModelUsage[]
}

/** A ticket agents' runs used tokens on within the range, with its usage over all its runs. */
export interface OverviewTicketUsage {
  id: string
  boardId: string
  boardName: string
  number: number
  title: string
  column: string
  tags: Tag[]
  usage: TicketUsage
}

export type OverviewActivity = Activity & {
  ticket: { number: number; title: string; boardId: string; boardName: string }
}

/** The most entries `GET /overview/activity` returns, the newest of the range. */
export const OVERVIEW_ACTIVITY_LIMIT = 100

export interface Overview {
  generatedAt: string
  /** Start of the range. */
  since: string
  days: OverviewRange
  totals: {
    boards: number
    open: number
    working: number
    review: number
    completed: number
    /** Agents working a ticket right now: one per ticket, so parallel runs under one name each count. */
    activeAgents: number
    workedMs: number
    usage: UsageTotals
  }
  agents: OverviewAgent[]
  /** Agents cleared from the overview that haven't done anything since; they aren't in `agents`. */
  hiddenAgents: string[]
  /** Plans ready for review on every board, whatever the range, longest waiting first. */
  plans: OverviewPlan[]
  boards: OverviewBoard[]
  disk: {
    /** When the agent supervisor last measured the agents' folders; null if it never has. */
    measuredAt: string | null
    /** Bytes in the agents' folders of boards that no longer exist. */
    deletedBoards: number
  }
  /** Every activity entry within the range, oldest first. */
  events: OverviewEvent[]
  sessions: WorkSession[]
  /** Tickets that reached the done column within the range, oldest first. */
  completions: OverviewCompletion[]
  /** Agent runs' token usage within the range, oldest first. */
  usage: OverviewUsage[]
  /** Tickets with runs within the range, most tokens first. */
  tickets: OverviewTicketUsage[]
  /** How each model and effort did on every board's decided tickets, over all time, the most tickets first. */
  settings: SettingReport[]
  /** The latest activity entries across all boards, newest first. */
  recent: OverviewActivity[]
}

/**
 * Updating ultrakanban itself, done on the host by the agent supervisor (`scripts/agent-supervisor.sh`): someone asks
 * for it in the app (`requested`), the supervisor picks it up (`running`), moves the checkout to origin's default
 * branch, rebuilds and restarts the board, and reports how it went (`done` or `failed`).
 */
const APP_UPDATE_STATES = ['idle', 'requested', 'running', 'done', 'failed'] as const
export type AppUpdateState = (typeof APP_UPDATE_STATES)[number]

export interface AppUpdate {
  state: AppUpdateState
  requestedAt: string | null
  requestedBy: string | null
  /** When it last finished, done or failed. */
  finishedAt: string | null
  /** What the supervisor last said about it: the new version, or why it failed. */
  message: string | null
  /** When the supervisor last checked in; null if it never has, so nothing would act on a request. */
  updaterSeenAt: string | null
  /** The checkout's commit, as `<short sha> <subject>`. */
  version: string | null
  /** Commits the checkout's default branch is behind origin, as of the supervisor's last fetch. */
  behind: number | null
  /** Its commits that aren't on origin: the update keeps them on a backup branch and leaves them out. */
  ahead: number | null
  /** The checkout's full commit sha. */
  commit: string | null
  /** The commit the running board was built from (`ULTRAKANBAN_COMMIT` at build time); null when unknown. */
  runningCommit: string | null
}

/** One of the Claude plan's usage limits: the current session, the week, or the week for one model. */
export interface ClaudeUsageLimit {
  label: string
  /** How much of it is used, 0 to 100. */
  percent: number
  /** When it resets; null if it isn't running (no usage yet in the window). */
  resetsAt: string | null
}

/**
 * Money the Claude account can spend on usage besides the plan's limits, in `currency` units, e.g. dollars. Neither
 * kind is API credits, the prepaid balance of a Claude Console organisation that API keys spend: the claude.ai login
 * the board reads usage with can't see that one.
 */
export interface ClaudeUsageCredit {
  /**
   * `grant`: dollars granted to the plan ("Credit grant"). `usage`: usage credits, what claude.ai calls extra usage,
   * bought there and spent once a plan limit is reached, while they are switched on ("Usage credits").
   */
  kind: 'grant' | 'usage'
  /** "Credit grant" or "Usage credits". */
  label: string
  /** Whether usage spends it now: usage credits only while switched on; a grant always. */
  enabled: boolean
  /** e.g. "USD". */
  currency: string
  used: number
  /** How much there is in all (the grant, or extra usage's spending limit); null when it has none. */
  limit: number | null
  /** How much of it is left; null when unknown (extra usage without a spending limit or balance). */
  remaining: number | null
  /** When it resets or runs out; null when it doesn't say. */
  resetsAt: string | null
}

/**
 * Whether a usage limit counts the week, for all models or for one (as opposed to the current session): the labels
 * the board gives them start with "Week" ("Week, all models", "Week, Opus"), or with "weekly" for kinds of limit it
 * doesn't know.
 */
export const isWeeklyLimit = (limit: Pick<ClaudeUsageLimit, 'label'>) => /^week/i.test(limit.label)

/** Whether a usage limit counts the current session, Claude's five-hour window ("Current session"). */
export const isSessionLimit = (limit: Pick<ClaudeUsageLimit, 'label'>) => /session/i.test(limit.label)

/**
 * The usage reserve, one setting for the whole Claude account rather than per board: how far agents may use the week
 * and the current session, each in percent (1 to 100) of its limit, null when off. Past either, agents claim no new
 * tickets (`claim-next`), leaving the rest for the user's own sessions; past a weekly limit of one model ("Week, Fable"),
 * no new tickets on that model. Tickets agents already hold still get runs for their feedback.
 */
export interface ClaudeUsageReserve {
  /** For the weekly limits, all models and per-model ones alike. */
  week: number | null
  /** For the current session. */
  session: number | null
  /**
   * Whether agents go on claiming new tickets once a limit is used up, with Claude then spending the account's usage
   * credits (see `ClaudeUsageCredit`) when they are on. False (the default) stops claiming there, keeping them for
   * people.
   */
  usageCredits: boolean
}

/**
 * What agents do once Claude usage runs out, one setting for the whole Claude account like the usage reserve: wait
 * until the limit resets (the default), or go on on the agents' API key, `AGENT_API_KEY` in their environment, which
 * never reaches the board. Runs on the key spend the API credits of its Claude Console organisation: money really
 * billed, unlike the estimated cost of runs on the plan.
 */
export interface AgentApiKey {
  /**
   * Whether a run that hits the usage limit is retried on the API key, and runs go on on it until the limit resets,
   * rather than the loop waiting for that. While the key is `usable`, a used-up limit doesn't stop `claim-next` either;
   * the usage reserve still does. Only limits that count every model: once one model's own runs out (`modelLimitsReached`),
   * runs on that model wait for it and tickets on it aren't claimed, while the others go on on the plan.
   */
  enabled: boolean
  /** Whether the agents last checked in with a key (`AgentHost.apiKey`). */
  available: boolean
  /** Most a run on the key may spend, in dollars (`claude -p --max-budget-usd`). */
  runBudgetUsd: number
  /** Most runs on the key may spend in a calendar month (UTC), in dollars; null for no cap. */
  monthlyBudgetUsd: number | null
  /** What runs on the key spent this calendar month (UTC), from the cost they reported. */
  spentThisMonthUsd: number
  /** Whether runs may go on on the key now: `enabled`, `available` and under the monthly cap. */
  usable: boolean
}

/** The reserve that applies to a usage limit: the week's to the weekly ones, the session's to the current session. */
export function reserveFor(limit: Pick<ClaudeUsageLimit, 'label'>, reserve: ClaudeUsageReserve) {
  return isWeeklyLimit(limit) ? reserve.week : isSessionLimit(limit) ? reserve.session : null
}

/**
 * How old a usage report can be and still hold agents back with the usage reserve (`ClaudeUsage.reserve`). The
 * supervisor reports every 5 minutes, so an older report means it stopped reporting: agents then claim as usual rather
 * than wait on a number nobody updates.
 */
export const CLAUDE_USAGE_FRESH_MINUTES = 30

/**
 * How much Claude usage is left, as the agent supervisor (`scripts/agent-supervisor.sh`, on the host) last read it from
 * Claude's usage endpoint with the host's claude login, and how much of it agents leave for the user.
 */
export interface ClaudeUsage {
  /** When the supervisor last reported; null if it never has. */
  reportedAt: string | null
  /** The subscription, e.g. "pro" or "max". */
  plan: string | null
  /**
   * When `limits` were read; null if they never were. A report with only an error keeps the last limits, so this can be
   * older than `reportedAt`.
   */
  limitsAt: string | null
  limits: ClaudeUsageLimit[]
  /** The credits the account can spend on usage besides its limits; empty when it has none. */
  credits: ClaudeUsageCredit[]
  /** Why the last report has no limits, e.g. no claude login on the host; the last limits stay until they go stale. */
  error: string | null
  /** How far agents may use the week and the current session (see `ClaudeUsageReserve`). */
  reserve: ClaudeUsageReserve
  /** Whether agents go on on their API key once usage runs out (see `AgentApiKey`). */
  apiKey: AgentApiKey
  /**
   * The limit that holds agents back right now: one at or over its reserve (see `reserveFor`) that hasn't reset since,
   * when the limits are fresh (`limitsAt`, see `CLAUDE_USAGE_FRESH_MINUTES`). Of several, the one that resets last (the most used of
   * those that reset together), as agents claim again only once all of them have. Null otherwise. Only limits that
   * count every model: those of one model are in `modelLimitsReached`.
   */
  reserveReached: ClaudeUsageLimit | null
  /**
   * Limits of one model (e.g. "Week, Fable", see `modelAlias`) that hold back new tickets on that model alone, as
   * `reserveReached` holds back all of them: at or over their reserve, or used up. Tickets on other models are still
   * claimed. The agents' API key doesn't stand in for these: it only carries runs on once the whole plan is used up.
   */
  modelLimitsReached: ClaudeUsageLimit[]
}

/** Where the board's GitHub token comes from: set on the Setup page, `GITHUB_TOKEN`, or the GitHub CLI's login. */
export type GitHubAuthSource = 'board' | 'env' | 'gh'

/** Logins the agent supervisor can run where the agents run, when asked to on the Setup page. */
export const AGENT_LOGIN_KINDS = ['github', 'claude'] as const
export type AgentLoginKind = (typeof AGENT_LOGIN_KINDS)[number]

/**
 * A login the agent supervisor runs for the agents (`gh auth login` or `claude auth login`), asked for on the Setup page:
 * `requested`, then `waiting` once it shows what to do (GitHub's one-time code, or Claude's sign-in link, whose code is
 * pasted back on the page), `checking` while it finishes, then `done` or `failed`.
 */
const AGENT_LOGIN_STATES = ['requested', 'waiting', 'checking', 'done', 'failed'] as const
export type AgentLoginState = (typeof AGENT_LOGIN_STATES)[number]

export interface AgentLogin {
  kind: AgentLoginKind
  state: AgentLoginState
  requestedAt: string
  /** Where to sign in: github.com/login/device, or Claude's sign-in link. */
  url: string | null
  /** GitHub's one-time code, to enter at `url`. */
  userCode: string | null
  /** Whether Claude's code was pasted and waits for the supervisor. */
  codeSent: boolean
  /** Why it failed, or what it logged in as. */
  message: string | null
  updatedAt: string
}

export const AGENT_API_KEY_SOURCES = ['app', 'env'] as const
export type AgentApiKeySource = (typeof AGENT_API_KEY_SOURCES)[number]

/**
 * Saving or removing the agents' API key in the app. The board passes a key on without keeping it: it holds it in memory
 * until the agent supervisor takes it, once, checks it with Anthropic and saves it where the agents run.
 */
export interface AgentApiKeyChange {
  action: 'save' | 'remove'
  /** `requested`: waits for the supervisor; `applying`: it took it; then `done`, or `failed` (`message` says why). */
  state: 'requested' | 'applying' | 'done' | 'failed'
  message: string | null
  requestedAt: string
}

/** The agent supervisor (`scripts/agent-supervisor.sh`) and the logins the agents have, as it last checked in. */
export interface AgentHost {
  /** When it last checked in; null if it never has. */
  seenAt: string | null
  /** `machine`: as services on the host itself; `container`: in the agents container. */
  runsIn: 'machine' | 'container' | null
  /** The GitHub account gh is logged in as; null if it isn't. */
  githubLogin: string | null
  /** The Claude account claude is logged in as (its email, or `token` for `CLAUDE_CODE_OAUTH_TOKEN`); null if it isn't. */
  claudeAccount: string | null
  /** git's commit name and email, as `Name <email>`; null when not set, so commits would fail. */
  gitIdentity: string | null
  /** Whether they have an API key to go on with once Claude usage runs out (see `AgentApiKey`). */
  apiKey: boolean
  /** Where that key is from: saved in the app, which goes first, or `AGENT_API_KEY` in their environment. */
  apiKeySource: AgentApiKeySource | null
  /** The latest key saved or removed in the app since the server started, and how that went. */
  apiKeyChange: AgentApiKeyChange | null
  /** The latest login asked for, if any. */
  login: AgentLogin | null
}

/**
 * Every board's agents at once, as the header shows them: switched off (`paused`) or on there, and which loops the agent
 * supervisor last found running. Switched off, the supervisor stops every loop and the containers their runs use, and
 * starts none; switched on again, it starts the loop of every board whose agent is on, as before.
 */
export interface AgentServices {
  paused: boolean
  /**
   * Whether the last switch on asked for the loops that run to be restarted too: stopped, with the containers their
   * runs use, and started again.
   */
  restart: boolean
  /** When it was last switched on or off, and by whom; null if it never has been. */
  changedAt: string | null
  changedBy: string | null
  /** The boards whose agent is on (with a repository): each should have a loop running unless paused. */
  wanted: string[]
  /** The boards whose loop the supervisor last found running. */
  running: string[]
  /**
   * Running loops that can't take any ticket: the boards where claiming one last failed, why (e.g. its in-progress
   * column is gone) and since when. Each stays until a claim there goes through or finds nothing to do. The usage
   * reserve holding agents back (`usage_reserve_reached`) doesn't count as failing.
   */
  claimErrors: AgentClaimError[]
  /** When the supervisor last reported them; null if it never has, so nothing would act on the switch. */
  reportedAt: string | null
  /** The switch (its `changedAt`) the supervisor had seen to when it reported; until it is `changedAt`, it is on its way. */
  handledAt: string | null
  /** The server's time when it answered, to judge `reportedAt` by: the browser's clock can be off from it. */
  serverTime: string
}

/** Why claiming a ticket on a board fails (see `AgentServices`). */
export interface AgentClaimError {
  boardId: string
  message: string
  /** When it first failed this way. */
  since: string
}

/** What the Setup page shows: the board's GitHub access and the agents'. */
export interface SetupStatus {
  github: {
    auth: GitHubAuthSource | null
    /** The account the token belongs to; null without a token, or if GitHub turned it down (`error`). */
    login: string | null
    error: string | null
  }
  agents: AgentHost
  /**
   * The server's time when it answered: the page judges the agents' check-in by it, since the server's clock can be off
   * from the browser's (Docker Desktop's VM's drifts, e.g. after the machine sleeps).
   */
  serverTime: string
}

export const GUARDRAIL_PLATFORMS = ['linux', 'darwin', 'windows'] as const
export const GUARDRAIL_HOST_KINDS = ['systemd', 'container', 'none'] as const

/** The machine that runs the agent loops, as the agent supervisor there reports it; never the browser's. */
export interface GuardrailHost {
  platform: (typeof GUARDRAIL_PLATFORMS)[number]
  /** What the agent runs live in there, which is what limits them. */
  kind: (typeof GUARDRAIL_HOST_KINDS)[number]
  memoryBytes: number
  swapBytes: number
  cpuCores: number
  /** The disk the agents' folders are on. */
  diskBytes: number
  diskFreeBytes: number
  reportedAt: string
}

/** The hardware limits that hold for all agent runs together, or for each run (`perRun`). */
export interface GuardrailLimits {
  memoryMaxBytes: number
  swapMaxBytes: number
  cpuCores: number
  tasksMax: number
}

type Nullable<T> = { [K in keyof T]: T[K] | null }

/** Limits of which any can be missing: null is no limit of its own. */
export type OptionalGuardrailLimits = Nullable<GuardrailLimits>

/** The limits to apply: what a person set, and the recommended default for the rest. */
export interface GuardrailValues extends GuardrailLimits {
  /** Null without per-run limits. */
  perRun: OptionalGuardrailLimits | null
  /** No run starts while the agents' disk has less than this free. */
  minFreeDiskBytes: number
  /** How many runs can go at once, across all boards. */
  maxParallelRuns: number
}

/** What a person set; null is the default. */
export type GuardrailSettings = Nullable<GuardrailValues>

export const GUARDRAIL_ENFORCEMENT_LEVELS = ['enforced', 'partial', 'none'] as const

/** Whether the machine can hold runs to a limit, and why not (or how). */
export interface GuardrailEnforcement {
  level: (typeof GUARDRAIL_ENFORCEMENT_LEVELS)[number]
  reason: string | null
}

/** The limits the machine really has now, whoever set them; null is no limit. */
export interface GuardrailsInEffect extends OptionalGuardrailLimits {
  /** From where the kernel slows runs down (MemoryHigh). The board sets none, so only something else does. */
  memoryHighBytes: number | null
}

/** What all agent runs use now. */
export interface GuardrailUsage {
  memoryBytes: number
  swapBytes: number
  cpuCores: number
  tasks: number
  runs: number
  at: string
}

/** A slice inside the agents' slice that ultrakanban didn't create and doesn't manage, with limits of its own. */
export interface UnmanagedSlice extends GuardrailsInEffect {
  unit: string
  /** What it uses now. */
  memoryBytes: number
}

/**
 * The hardware limits for agent runs: what a person set, what is recommended for the machine, and what the agent
 * supervisor there last reported of it. Null or empty where nothing was reported yet.
 */
export interface Guardrails {
  settings: GuardrailSettings
  /** The recommended values (see `defaultGuardrails`). */
  defaults: GuardrailValues | null
  /** The settings, or the default where one is null. */
  effective: GuardrailValues | null
  host: GuardrailHost | null
  /** Whether the limits can be set: only on Linux, when the machine says it can enforce them. */
  supported: boolean
  unsupportedReason: string | null
  /** By limit; one is missing until the machine reports it. */
  enforcement: Partial<Record<keyof GuardrailValues, GuardrailEnforcement>>
  inEffect: GuardrailsInEffect | null
  /** Files other than the board's that set the limits in effect. */
  overrides: string[]
  usage: GuardrailUsage | null
  /** Only those active now. */
  unmanaged: UnmanagedSlice[]
}

/** The hardware limits a run can hit: memory, processes, or the free disk space falling below the minimum. */
export const HIT_LIMITS = ['memory', 'tasks', 'disk'] as const
/** Whether a run hit its own limit (`run`) or the one for all runs together (`all`). */
export const HIT_LIMIT_SCOPES = ['run', 'all'] as const

/** From this many hits on a ticket on, its run is stopped and it waits for a person (see `LimitHitResult`). */
export const LIMIT_HITS_BEFORE_STOP = 2
/** Most hits `GET /system/guardrails/hits` returns. */
export const LIMIT_HITS_MAX = 200

/** An agent run that hit a hardware limit. */
export interface LimitHit {
  id: number
  boardId: string
  boardName: string
  ticketId: string
  ticketNumber: number
  ticketTitle: string
  agent: string
  /** The run's id, as the agent loop names it. */
  run: string
  limit: (typeof HIT_LIMITS)[number]
  scope: (typeof HIT_LIMIT_SCOPES)[number]
  /** The limit's value: bytes for memory and disk (the least free space), a count for tasks. */
  value: number
  /** The name of the process that was killed, when known. */
  process: string | null
  /** Whether the run was to be stopped for it. */
  stopped: boolean
  createdAt: string
}

/** The answer to a reported hit. */
export interface LimitHitResult {
  /** The ticket's hits since a person last commented on it, or a repeating ticket was last sent back; this one too. */
  hits: number
  /** Whether the loop should stop the run: from `LIMIT_HITS_BEFORE_STOP` hits on. */
  stop: boolean
}

/** Why a ticket is stopped at a hardware limit: the hit that stopped it, and how many there were so far. */
export type LimitStop = Pick<LimitHit, 'limit' | 'scope' | 'value' | 'process'> & { hits: number }
