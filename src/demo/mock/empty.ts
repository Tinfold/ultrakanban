import {
  type AgentServices,
  type AgentSuggestion,
  type AppUpdate,
  type BoardDetail,
  type BoardDiskBreakdown,
  type BoardSummary,
  type ClaudeUsage,
  type LocalPullRequestDetail,
  type LocalPullRequestDiff,
  type LocalRepositoryCheck,
  type MergePlan,
  noUsage,
  type Overview,
  type OverviewRange,
  type Plan,
  type PlanDetail,
  type RoutingComparison,
  type SetupStatus,
  type Guardrails,
} from '@shared/domain'

// What the router answers for the parts a world leaves out.

const DAY_MS = 24 * 60 * 60_000
const now = () => new Date().toISOString()

export const emptyBoardDetail = (board: BoardSummary): BoardDetail => ({
  board,
  columns: [],
  tags: [],
  epics: [],
  tickets: [],
  archivedCount: 0,
})

export const emptyPlanDetail = (plan: Plan): PlanDetail => ({
  ...plan,
  revisions: [],
  comments: [],
  feedback: [],
  tickets: [],
})

export const emptyDiff = ({ baseSha, headSha }: LocalPullRequestDetail): LocalPullRequestDiff => ({
  baseSha: baseSha ?? '',
  headSha: headSha ?? '',
  files: [],
  conflicts: [],
})

export const emptyMergePlan = (): MergePlan => ({ items: [], methods: ['squash', 'merge', 'rebase'] })

export const emptyRouting = (): RoutingComparison => ({
  unit: 'usd',
  sources: [],
  verdict: null,
})

export const emptyAgentSuggestion = (): AgentSuggestion => ({ suggestion: null, options: [], routing: emptyRouting() })

export const emptyDiskUsage = (): BoardDiskBreakdown => ({
  attachments: {
    images: { count: 0, bytes: 0 },
    videos: { count: 0, bytes: 0 },
    files: { count: 0, bytes: 0 },
    finished: { count: 0, bytes: 0 },
    tickets: [],
  },
  agent: null,
})

export function emptyOverview(days: OverviewRange): Overview {
  const at = Date.now()
  return {
    generatedAt: new Date(at).toISOString(),
    since: new Date(at - days * DAY_MS).toISOString(),
    days,
    totals: {
      boards: 0,
      open: 0,
      working: 0,
      review: 0,
      completed: 0,
      activeAgents: 0,
      workedMs: 0,
      usage: noUsage(),
    },
    agents: [],
    hiddenAgents: [],
    plans: [],
    boards: [],
    disk: { measuredAt: null, deletedBoards: 0 },
    events: [],
    sessions: [],
    completions: [],
    usage: [],
    tickets: [],
    settings: [],
    recent: [],
  }
}

/** No usage reported yet. */
export const emptyClaudeUsage = (): ClaudeUsage => ({
  reportedAt: null,
  plan: null,
  limitsAt: null,
  limits: [],
  credits: [],
  error: null,
  reserve: { week: null, session: null, usageCredits: false },
  apiKey: {
    enabled: false,
    available: false,
    runBudgetUsd: 5,
    monthlyBudgetUsd: null,
    spentThisMonthUsd: 0,
    usable: false,
  },
  reserveReached: null,
  modelLimitsReached: [],
})

/** Everything set up, so no page asks for it. */
export function defaultSetup(): SetupStatus {
  const at = now()
  return {
    github: { auth: 'gh', login: 'octocat', error: null },
    agents: {
      seenAt: at,
      runsIn: 'machine',
      githubLogin: 'octocat',
      claudeAccount: 'dev@example.com',
      gitIdentity: 'Octo Cat <dev@example.com>',
      apiKey: false,
      apiKeySource: null,
      apiKeyChange: null,
      login: null,
    },
    serverTime: at,
  }
}

/** The agents on, with the loop of each of these boards running. */
export function defaultAgentServices(boardIds: string[] = []): AgentServices {
  const at = now()
  return {
    paused: false,
    restart: false,
    changedAt: null,
    changedBy: null,
    wanted: boardIds,
    running: boardIds,
    claimErrors: [],
    reportedAt: at,
    handledAt: null,
    serverTime: at,
  }
}

/** Up to date. */
export const noAppUpdate = (): AppUpdate => ({
  state: 'idle',
  requestedAt: null,
  requestedBy: null,
  finishedAt: null,
  message: null,
  updaterSeenAt: now(),
  version: null,
  behind: 0,
  ahead: 0,
  commit: null,
  runningCommit: null,
})

export const readyRepository = (path: string): LocalRepositoryCheck => ({
  path,
  resolvedPath: path,
  state: 'ready',
  branch: 'main',
  creatable: false,
  problem: null,
})

/** The hardware limits before any machine was reported. */
export const noGuardrails = (): Guardrails => ({
  settings: {
    memoryMaxBytes: null,
    swapMaxBytes: null,
    cpuCores: null,
    tasksMax: null,
    perRun: null,
    minFreeDiskBytes: null,
    maxParallelRuns: null,
  },
  defaults: null,
  effective: null,
  host: null,
  supported: false,
  unsupportedReason: 'Currently not supported',
  enforcement: {},
  inEffect: null,
  overrides: [],
  usage: null,
  unmanaged: [],
})
