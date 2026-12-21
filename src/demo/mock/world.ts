import type {
  Activity,
  AgentServices,
  AgentSuggestion,
  AppUpdate,
  Attachment,
  BoardDetail,
  BoardDiskBreakdown,
  BoardSummary,
  ClaudeUsage,
  JevSuggestion,
  LiveRun,
  LocalCommit,
  LocalPullRequestDetail,
  LocalPullRequestDiff,
  LocalRepositoryCheck,
  MergePlan,
  MergeRun,
  Overview,
  OverviewActivity,
  OverviewRange,
  Plan,
  PlanDetail,
  RunRecord,
  SetupStatus,
  Ticket,
} from '@shared/domain'

/** Something the world keeps per board, ticket, plan or column, by its id. */
export type ById<T> = Readonly<Record<string, T>>

/** A local pull request with what its page shows. Without a diff or commits, it has none. */
export interface DemoLocalPullRequest {
  readonly detail: LocalPullRequestDetail
  readonly diff?: LocalPullRequestDiff
  readonly commits?: readonly LocalCommit[]
}

/**
 * Everything the app can read, as the API would answer it. Only `boards` is required: the router answers for a slice
 * that is left out with a valid empty answer. The world is never changed in place, only replaced by a new one that
 * shares what stayed the same: that is how `changedBoards` sees what changed.
 */
export interface DemoWorld {
  readonly boards: readonly BoardSummary[]
  /** By board id. A board without one has no columns and no tickets. */
  readonly boardDetails?: ById<BoardDetail>
  /** By ticket id, oldest first. */
  readonly activity?: ById<readonly Activity[]>
  /** By ticket id, newest first. */
  readonly runs?: ById<readonly RunRecord[]>
  /** By ticket id. */
  readonly liveRuns?: ById<LiveRun | null>
  /** By ticket id. */
  readonly attachments?: ById<readonly Attachment[]>
  /** By column id. */
  readonly idleTickets?: ById<readonly Ticket[]>
  /** By board id, newest first. */
  readonly plans?: ById<readonly Plan[]>
  /** By plan id. A plan of `plans` without one has no revisions and no comments. */
  readonly planDetails?: ById<PlanDetail>
  /** By board id. */
  readonly mergePlans?: ById<MergePlan>
  /** By board id. */
  readonly mergeRuns?: ById<MergeRun | null>
  /** By board id. */
  readonly localPullRequests?: ById<readonly DemoLocalPullRequest[]>
  /** By board id. */
  readonly agentSuggestions?: ById<AgentSuggestion>
  /**
   * By board id: Jev's answer to `POST /boards/:id/jev-suggestion`, which the ticket dialog and the new-ticket form send.
   * A board without one answers as the server does without a TypeSafe key.
   */
  readonly jevSuggestions?: ById<JevSuggestion>
  /** By board id. */
  readonly diskUsage?: ById<BoardDiskBreakdown>
  readonly overviews?: Readonly<Partial<Record<OverviewRange, Overview>>>
  /** Newest first, on every board; the router picks out the range and board asked for. */
  readonly overviewActivity?: readonly OverviewActivity[]
  readonly claudeUsage?: ClaudeUsage
  readonly setup?: SetupStatus
  readonly agentServices?: AgentServices
  readonly appUpdate?: AppUpdate
  /** Where the GitHub token comes from; that of `setup` when left out. */
  readonly github?: SetupStatus['github']['auth']
  /** By the path that is checked. Any other path is a repository that is ready to use. */
  readonly localRepositories?: ById<LocalRepositoryCheck>
}

/** A world of these boards, listed in this order, and whatever else it is given. */
export function createWorld(
  details: readonly BoardDetail[],
  slices: Omit<DemoWorld, 'boards' | 'boardDetails'> = {},
): DemoWorld {
  return {
    ...slices,
    boards: details.map((detail) => detail.board),
    boardDetails: Object.fromEntries(details.map((detail) => [detail.board.id, detail])),
  }
}

/** The world with one board replaced, in its details and in the list of boards. */
export function withBoard(world: DemoWorld, detail: BoardDetail): DemoWorld {
  const { board } = detail
  const listed = world.boards.some(({ id }) => id === board.id)
  return {
    ...world,
    boards: listed ? world.boards.map((other) => (other.id === board.id ? board : other)) : [...world.boards, board],
    boardDetails: { ...world.boardDetails, [board.id]: detail },
  }
}

/** The ids of every board in the world. */
export const boardIds = (world: DemoWorld) => [
  ...new Set([...world.boards.map(({ id }) => id), ...Object.keys(world.boardDetails ?? {})]),
]

/** Keys whose value isn't the same object in both. */
function changedKeys(before: ById<unknown> = {}, after: ById<unknown> = {}) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((key) => before[key] !== after[key])
}

const BOARD_SLICES = [
  'boardDetails',
  'plans',
  'mergePlans',
  'mergeRuns',
  'localPullRequests',
  'agentSuggestions',
  'diskUsage',
] as const satisfies readonly (keyof DemoWorld)[]
const TICKET_SLICES = ['activity', 'runs', 'liveRuns', 'attachments'] as const satisfies readonly (keyof DemoWorld)[]
/** Slices that aren't about one board: a change to one counts as a change to all of them. */
const GLOBAL_SLICES = [
  'overviews',
  'overviewActivity',
  'claudeUsage',
  'setup',
  'agentServices',
  'appUpdate',
  'github',
  'localRepositories',
] as const satisfies readonly (keyof DemoWorld)[]

/** The boards that differ between two worlds, by comparing what they are made of by reference. */
export function changedBoards(before: DemoWorld, after: DemoWorld): string[] {
  if (before === after) return []
  const all = [...new Set([...boardIds(after), ...boardIds(before)])]
  if (GLOBAL_SLICES.some((slice) => before[slice] !== after[slice])) return all

  const changed = new Set<string>()
  for (const id of all) {
    if (before.boards.find((board) => board.id === id) !== after.boards.find((board) => board.id === id)) {
      changed.add(id)
    }
  }
  for (const slice of BOARD_SLICES) for (const id of changedKeys(before[slice], after[slice])) changed.add(id)

  const tickets = new Set(TICKET_SLICES.flatMap((slice) => changedKeys(before[slice], after[slice])))
  const columns = new Set(changedKeys(before.idleTickets, after.idleTickets))
  const plans = new Set(changedKeys(before.planDetails, after.planDetails))
  for (const world of [before, after]) {
    for (const [id, detail] of Object.entries(world.boardDetails ?? {})) {
      if (detail.tickets.some((ticket) => tickets.has(ticket.id))) changed.add(id)
      if (detail.columns.some((column) => columns.has(column.id))) changed.add(id)
    }
    for (const plan of plans) {
      const boardId = world.planDetails?.[plan]?.boardId
      if (boardId) changed.add(boardId)
    }
  }
  return all.filter((id) => changed.has(id))
}
