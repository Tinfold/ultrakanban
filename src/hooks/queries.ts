import { keepPreviousData, useQuery } from '@tanstack/react-query'
import type { LocalPullRequestDiff, OverviewRange } from '@shared/domain'
import { agentsSwitching, loopsChanging } from '@/lib/agents-switch'
import { api } from '@/lib/api'
import { withoutPendingDeletes } from '@/lib/board-updates'

export const queryKeys = {
  boards: ['boards'] as const,
  board: (boardId: string) => ['board', boardId] as const,
  activity: (ticketId: string) => ['activity', ticketId] as const,
  allActivity: ['activity'] as const,
  runs: (ticketId: string) => ['runs', ticketId] as const,
  /** Under `runs`, so live updates refetch it with them. */
  liveRun: (ticketId: string) => ['runs', ticketId, 'live'] as const,
  allRuns: ['runs'] as const,
  attachments: (ticketId: string) => ['attachments', ticketId] as const,
  allAttachments: ['attachments'] as const,
  github: ['github'] as const,
  localRepository: (path: string) => ['local-repository', path] as const,
  idleTickets: (columnId: string) => ['idle-tickets', columnId] as const,
  diskUsage: (boardId: string) => ['disk-usage', boardId] as const,
  mergePlan: (boardId: string) => ['merge-plan', boardId] as const,
  mergeRun: (boardId: string) => ['merge-run', boardId] as const,
  overview: (days: OverviewRange) => ['overview', days] as const,
  // Under `allOverviews`, so live updates refresh it with the overview.
  overviewActivity: (days: OverviewRange, board: string | undefined) => ['overview', 'activity', days, board] as const,
  allOverviews: ['overview'] as const,
  appUpdate: ['app-update'] as const,
  claudeUsage: ['claude-usage'] as const,
  setup: ['setup'] as const,
  agentServices: ['agent-services'] as const,
  plans: (boardId: string) => ['plans', boardId] as const,
  /** Not under `plans`: a plan's id is enough to find it. Live updates refetch all of them. */
  plan: (planId: string) => ['plan', planId] as const,
  allPlans: ['plan'] as const,
  localPullRequests: (boardId: string) => ['local-pull-request', boardId] as const,
  localPullRequest: (boardId: string, number: number) => ['local-pull-request', boardId, number] as const,
  localPullRequestCommits: (boardId: string, number: number) =>
    ['local-pull-request', boardId, number, 'commits'] as const,
  /** Not under `localPullRequests`, so board changes don't refetch it: it only changes with the commits it compares. */
  localPullRequestDiff: (boardId: string, number: number, commits: readonly string[] | null) =>
    ['local-pull-request-diff', boardId, number, commits] as const,
  /** Like the diff, by the commits compared. */
  localPullRequestFile: (boardId: string, number: number, baseSha: string, headSha: string, path: string) =>
    ['local-pull-request-file', boardId, number, baseSha, headSha, path] as const,
}

export const useBoards = () => useQuery({ queryKey: queryKeys.boards, queryFn: api.listBoards })

/** Tickets waiting to be deleted stay hidden, even when the board is refetched meanwhile. */
export const useBoard = (boardId: string) =>
  useQuery({
    queryKey: queryKeys.board(boardId),
    queryFn: () => api.getBoard(boardId),
    select: withoutPendingDeletes,
    retry: false,
  })

/** The board's plans, newest first. */
export const usePlans = (boardId: string) =>
  useQuery({ queryKey: queryKeys.plans(boardId), queryFn: () => api.listPlans(boardId) })

/** A plan with its revisions and comments. */
export const usePlan = (planId: string) =>
  useQuery({ queryKey: queryKeys.plan(planId), queryFn: () => api.getPlan(planId) })

export const useTicketActivity = (ticketId: string) =>
  useQuery({ queryKey: queryKeys.activity(ticketId), queryFn: () => api.listActivity(ticketId) })

/** What the agent's runs on the ticket did and how they ended (see `RunRecord`), newest first. */
export const useTicketRuns = (ticketId: string) =>
  useQuery({ queryKey: queryKeys.runs(ticketId), queryFn: () => api.listRuns(ticketId) })

/** The run working the ticket with its tool calls so far (see `LiveRun`), fetched only while `enabled`. */
export const useLiveRun = (ticketId: string, enabled: boolean) =>
  useQuery({ queryKey: queryKeys.liveRun(ticketId), queryFn: () => api.getLiveRun(ticketId), enabled })

export const useLocalPullRequest = (boardId: string, number: number) =>
  useQuery({
    queryKey: queryKeys.localPullRequest(boardId, number),
    queryFn: () => api.getLocalPullRequest(boardId, number),
    retry: false,
  })

/**
 * What a local pull request changes, read from the board's local repository. Its commits are cheap to read, so they are
 * refetched on every board change, and the diff only when they change: a push to its branch, a rebase, or its commits
 * reaching the base.
 */
export const useLocalPullRequestDiff = (boardId: string, number: number) => {
  const commits = useQuery({
    queryKey: queryKeys.localPullRequestCommits(boardId, number),
    queryFn: () => api.localPullRequestCommits(boardId, number),
    retry: false,
  })
  // Unreadable commits make the diff unreadable too, and its request says why.
  const shas = commits.isError ? null : (commits.data?.map((commit) => commit.sha) ?? null)
  return useQuery({
    queryKey: queryKeys.localPullRequestDiff(boardId, number, shas),
    queryFn: () => api.localPullRequestDiff(boardId, number),
    enabled: !commits.isPending,
    placeholderData: keepPreviousData,
    staleTime: Infinity,
    retry: false,
  })
}

/** A file of a local pull request's diff before and after, whole; read again when the diff's commits change. */
export const useLocalPullRequestFile = (
  boardId: string,
  number: number,
  { baseSha, headSha }: Pick<LocalPullRequestDiff, 'baseSha' | 'headSha'>,
  path: string,
) =>
  useQuery({
    queryKey: queryKeys.localPullRequestFile(boardId, number, baseSha, headSha, path),
    queryFn: () => api.localPullRequestFile(boardId, number, path),
    placeholderData: keepPreviousData,
    staleTime: Infinity,
    retry: false,
  })

export const useGitHubStatus = () =>
  useQuery({ queryKey: queryKeys.github, queryFn: api.githubStatus, staleTime: 5 * 60_000 })

/** What is at a local repository path (see `LocalRepositoryCheck`); checked again whenever it is shown. */
export const useLocalRepositoryCheck = (path: string, enabled: boolean) =>
  useQuery({
    queryKey: queryKeys.localRepository(path),
    queryFn: () => api.checkLocalRepository(path),
    enabled,
    staleTime: 0,
    // While a new path is checked, the last one's answer stays rather than the line going blank at each keystroke.
    placeholderData: keepPreviousData,
  })

export const useTicketAttachments = (ticketId: string) =>
  useQuery({ queryKey: queryKeys.attachments(ticketId), queryFn: () => api.listAttachments(ticketId) })

/** Keeps showing the previous range while another one loads. */
export const useOverview = (days: OverviewRange) =>
  useQuery({ queryKey: queryKeys.overview(days), queryFn: () => api.overview(days), placeholderData: keepPreviousData })

/** The overview's activity feed over `days`, on every board or on `board` only; fetched only while `enabled`. */
export const useOverviewActivity = (days: OverviewRange, board: string | undefined, enabled: boolean) =>
  useQuery({
    queryKey: queryKeys.overviewActivity(days, board),
    queryFn: () => api.overviewActivity(days, board),
    placeholderData: keepPreviousData,
    enabled,
  })

/** A column's tickets no agent is working on. Checked every minute, since tickets become idle as time passes. */
export const useIdleTickets = (columnId: string, enabled: boolean) =>
  useQuery({
    queryKey: queryKeys.idleTickets(columnId),
    queryFn: () => api.idleTickets(columnId),
    enabled,
    refetchInterval: 60_000,
  })

/** What the board's disk space is made of, for its Disk usage dialog. */
export const useDiskUsage = (boardId: string) =>
  useQuery({ queryKey: queryKeys.diskUsage(boardId), queryFn: () => api.diskUsage(boardId) })

/** Asks GitHub about every pull request in review, so it is only loaded while needed. */
export const useMergePlan = (boardId: string, enabled: boolean) =>
  useQuery({
    queryKey: queryKeys.mergePlan(boardId),
    queryFn: () => api.mergePlan(boardId),
    enabled,
    // Dropped once the dialog closes, so it never shows pull requests merged since.
    gcTime: 0,
    retry: false,
  })

/** The board's latest "merge all" run, followed closely while it runs. */
export const useMergeRun = (boardId: string, enabled: boolean) =>
  useQuery({
    queryKey: queryKeys.mergeRun(boardId),
    queryFn: () => api.mergeRun(boardId),
    enabled,
    refetchInterval: (query) => (query.state.data?.status === 'running' ? 1000 : false),
  })

/** Checked every few seconds while an update is on its way, so the header follows it through the restart. */
export const useAppUpdate = () =>
  useQuery({
    queryKey: queryKeys.appUpdate,
    queryFn: api.appUpdate,
    refetchInterval: (query) => {
      const state = query.state.data?.state
      return state === 'requested' || state === 'running' ? 3000 : 60_000
    },
  })

/** Checked every few seconds after switching agents off or on, until the supervisor has seen to it. */
export const useAgentServices = () =>
  useQuery({
    queryKey: queryKeys.agentServices,
    queryFn: api.agentServices,
    refetchInterval: (query) => {
      const services = query.state.data
      if (!services) return 30_000
      return agentsSwitching(services) ? 2000 : loopsChanging(services) ? 5000 : 30_000
    },
  })

/** The supervisor reports Claude usage every few minutes. */
export const useClaudeUsage = () =>
  useQuery({ queryKey: queryKeys.claudeUsage, queryFn: api.claudeUsage, refetchInterval: 60_000 })

/**
 * Followed closely while a login runs, so the page shows GitHub's code or Claude's link as soon as they are there, and
 * while the supervisor saves an API key.
 */
export const useSetup = () =>
  useQuery({
    queryKey: queryKeys.setup,
    queryFn: api.setup,
    refetchInterval: (query) => {
      const { login, apiKeyChange } = query.state.data?.agents ?? {}
      const busy = ['requested', 'waiting', 'checking', 'applying']
      return [login, apiKeyChange].some((task) => task && busy.includes(task.state)) ? 2000 : 30_000
    },
  })
