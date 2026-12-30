import type {
  Activity,
  AgentHost,
  AgentServices,
  AgentLoginKind,
  AgentSuggestion,
  AppUpdate,
  ApiErrorBody,
  Attachment,
  AttachmentCleanup,
  ClaudeUsage,
  BoardDetail,
  BoardDiskBreakdown,
  BoardSummary,
  Column,
  Epic,
  Guardrails,
  LimitHit,
  LocalCommit,
  LocalPullRequestDetail,
  LocalPullRequestComment,
  LocalPullRequestDiff,
  LocalRepositoryCheck,
  MergeMethod,
  MergePlan,
  MergeRun,
  Overview,
  OverviewActivity,
  OverviewRange,
  LiveRun,
  Plan,
  PlanComment,
  PlanDetail,
  PlanStatus,
  RunRecord,
  SetupStatus,
  Tag,
  Ticket,
} from '@shared/domain'
import type {
  BoardExport,
  BulkTicketsInput,
  CreateBoardInput,
  CreateColumnInput,
  CreateEpicInput,
  CreateGitHubRepoInput,
  CreatePlanInput,
  ApplyPlanInput,
  PlanCommentInput,
  UpdatePlanCommentInput,
  UpdatePlanInput,
  CreateTagInput,
  CreateTicketInput,
  LocalPullRequestCommentInput,
  MoveTicketInput,
  SetAgentApiKeyInput,
  SetGuardrails,
  SetUsageReserveInput,
  UpdateBoardInput,
  UpdateColumnInput,
  UpdateEpicInput,
  UpdateTagInput,
  UpdateTicketInput,
} from '@shared/schemas'
import { readActor } from './actor'

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  /** More about the error, e.g. the ticket as it is now on a `version_conflict`. */
  readonly details?: unknown

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }
}

/** Sends JSON, or `FormData` as multipart (the browser sets its content type). */
async function request<T>(method: string, path: string, body?: unknown, keepalive?: boolean): Promise<T> {
  const json = body !== undefined && !(body instanceof FormData)
  const response = await fetch(`/api${path}`, {
    method,
    keepalive,
    headers: { 'X-Actor': readActor(), ...(json && { 'Content-Type': 'application/json' }) },
    body: json ? JSON.stringify(body) : (body as FormData | undefined),
  })
  if (!response.ok) {
    const data = (await response.json().catch(() => null)) as ApiErrorBody | null
    throw new ApiError(
      response.status,
      data?.error.code ?? 'http_error',
      data?.error.message ?? response.statusText,
      data?.error.details,
    )
  }
  return response.status === 204 ? (undefined as T) : response.json()
}

const query = (params: Record<string, string | undefined>) => {
  const search = new URLSearchParams(Object.entries(params).filter((entry): entry is [string, string] => !!entry[1]))
  return search.size ? `?${search}` : ''
}

export const api = {
  listBoards: () => request<BoardSummary[]>('GET', '/boards'),
  // Archived tickets too: the board shows them in a lane of their own.
  getBoard: (boardId: string) => request<BoardDetail>('GET', `/boards/${boardId}?archived=true`),
  createBoard: (input: CreateBoardInput) => request<BoardSummary>('POST', '/boards', input),
  updateBoard: (boardId: string, input: UpdateBoardInput) =>
    request<BoardSummary>('PATCH', `/boards/${boardId}`, input),
  deleteBoard: (boardId: string) => request<void>('DELETE', `/boards/${boardId}`),
  exportBoard: (boardId: string) => request<BoardExport>('GET', `/boards/${boardId}/export`),
  createGitHubRepo: (boardId: string, input: CreateGitHubRepoInput) =>
    request<BoardSummary>('POST', `/boards/${boardId}/github-repo`, input),
  importBoard: (data: unknown) => request<BoardSummary>('POST', '/boards/import', data),

  createColumn: (boardId: string, input: CreateColumnInput) =>
    request<Column>('POST', `/boards/${boardId}/columns`, input),
  updateColumn: (columnId: string, input: UpdateColumnInput) => request<Column>('PATCH', `/columns/${columnId}`, input),
  moveColumn: (columnId: string, position: number) =>
    request<Column>('POST', `/columns/${columnId}/move`, { position }),
  deleteColumn: (columnId: string, moveTicketsTo?: string) =>
    request<void>(
      'DELETE',
      `/columns/${columnId}${query({ moveTicketsTo, deleteTickets: moveTicketsTo ? undefined : 'true' })}`,
    ),
  idleTickets: (columnId: string) => request<Ticket[]>('GET', `/columns/${columnId}/idle-tickets`),
  archiveColumnTickets: (columnId: string) => request<Ticket[]>('POST', `/columns/${columnId}/archive`),
  releaseIdleTickets: (columnId: string, moveTo: string) =>
    request<Ticket[]>('POST', `/columns/${columnId}/release-idle`, { moveTo }),

  createTag: (boardId: string, input: CreateTagInput) => request<Tag>('POST', `/boards/${boardId}/tags`, input),
  updateTag: (tagId: string, input: UpdateTagInput) => request<Tag>('PATCH', `/tags/${tagId}`, input),
  deleteTag: (tagId: string) => request<void>('DELETE', `/tags/${tagId}`),

  createEpic: (boardId: string, input: CreateEpicInput) => request<Epic>('POST', `/boards/${boardId}/epics`, input),
  updateEpic: (epicId: string, input: UpdateEpicInput) => request<Epic>('PATCH', `/epics/${epicId}`, input),
  deleteEpic: (epicId: string) => request<void>('DELETE', `/epics/${epicId}`),

  /** The board's plans, newest first: all of them, or only those in `statuses`. */
  listPlans: (boardId: string, statuses?: PlanStatus[]) => {
    const search = new URLSearchParams()
    for (const status of statuses ?? []) search.append('status', status)
    return request<Plan[]>('GET', `/boards/${boardId}/plans${search.size ? `?${search}` : ''}`)
  },
  getPlan: (planId: string) => request<PlanDetail>('GET', `/plans/${planId}`),
  createPlan: (boardId: string, input: CreatePlanInput) => request<Plan>('POST', `/boards/${boardId}/plans`, input),
  updatePlan: (planId: string, input: UpdatePlanInput) => request<Plan>('PATCH', `/plans/${planId}`, input),
  deletePlan: (planId: string) => request<void>('DELETE', `/plans/${planId}`),
  commentOnPlan: (planId: string, input: PlanCommentInput) =>
    request<PlanComment>('POST', `/plans/${planId}/comments`, input),
  updatePlanComment: (planId: string, commentId: string, input: UpdatePlanCommentInput) =>
    request<PlanComment>('PATCH', `/plans/${planId}/comments/${commentId}`, input),
  deletePlanComment: (planId: string, commentId: string) =>
    request<void>('DELETE', `/plans/${planId}/comments/${commentId}`),
  /** Sends the actor's draft comments (and `body`, if any) to the plan's agent for a new revision. */
  sendPlanFeedback: (planId: string, body?: string) =>
    request<PlanDetail>('POST', `/plans/${planId}/feedback`, body ? { body } : {}),
  /** Approves the plan's latest revision, creating its tickets, epics, tags and blockers. */
  applyPlan: (planId: string, input: ApplyPlanInput) => request<PlanDetail>('POST', `/plans/${planId}/approve`, input),
  discardPlan: (planId: string) => request<Plan>('POST', `/plans/${planId}/discard`),
  reopenPlan: (planId: string) => request<Plan>('POST', `/plans/${planId}/reopen`),
  retryPlan: (planId: string) => request<Plan>('POST', `/plans/${planId}/retry`),
  stopPlanRun: (planId: string) => request<Plan>('POST', `/plans/${planId}/stop`),

  /** A model and effort for a ticket about to be created, from how similar tickets went. */
  agentSuggestion: (boardId: string, input: { title: string; tags: string[]; steps: number }) => {
    const search = new URLSearchParams({ title: input.title, steps: String(input.steps) })
    for (const tag of input.tags) search.append('tag', tag)
    return request<AgentSuggestion>('GET', `/boards/${boardId}/agent-suggestion?${search}`)
  },
  createTicket: (boardId: string, input: CreateTicketInput) =>
    request<Ticket>('POST', `/boards/${boardId}/tickets`, input),
  updateTicket: (ticketId: string, input: UpdateTicketInput) => request<Ticket>('PATCH', `/tickets/${ticketId}`, input),
  moveTicket: (ticketId: string, input: MoveTicketInput) => request<Ticket>('POST', `/tickets/${ticketId}/move`, input),
  /** Kept alive so a delete sent as the page closes still arrives. */
  deleteTicket: (ticketId: string) => request<void>('DELETE', `/tickets/${ticketId}`, undefined, true),
  /** Kept alive, like `deleteTicket`, for bulk deletes sent as the page closes. */
  bulkTickets: (boardId: string, input: BulkTicketsInput) =>
    request<{ tickets: Ticket[] }>('POST', `/boards/${boardId}/tickets/bulk`, input, true),
  listActivity: (ticketId: string) => request<Activity[]>('GET', `/tickets/${ticketId}/activity`),
  /** The ticket's latest agent runs, newest first. */
  listRuns: (ticketId: string) => request<RunRecord[]>('GET', `/tickets/${ticketId}/runs`),
  /** The run working the ticket with its tool calls so far, or null while none is. */
  getLiveRun: (ticketId: string) => request<LiveRun | null>('GET', `/tickets/${ticketId}/run`),
  /** Sends a repeating ticket from the done column back to be worked again now. */
  repeatTicket: (ticketId: string) => request<Ticket>('POST', `/tickets/${ticketId}/repeat`),
  approvePlan: (ticketId: string) => request<Ticket>('POST', `/tickets/${ticketId}/approve`),
  stopRun: (ticketId: string) => request<Ticket>('POST', `/tickets/${ticketId}/stop`),
  syncPullRequest: (ticketId: string) => request<Ticket>('POST', `/tickets/${ticketId}/pull-request/sync`),
  mergeTicket: (ticketId: string, method: MergeMethod) =>
    request<Ticket>('POST', `/tickets/${ticketId}/merge`, { method }),
  fixConflicts: (boardId: string) => request<{ tickets: Ticket[] }>('POST', `/boards/${boardId}/fix-conflicts`),
  githubStatus: () => request<{ auth: SetupStatus['github']['auth'] }>('GET', '/github'),
  checkLocalRepository: (path: string) => request<LocalRepositoryCheck>('GET', `/local-repository${query({ path })}`),
  createLocalRepository: (path: string) => request<LocalRepositoryCheck>('POST', '/local-repository', { path }),
  listAttachments: (ticketId: string) => request<Attachment[]>('GET', `/tickets/${ticketId}/attachments`),
  uploadAttachment: (ticketId: string, file: File) => {
    const form = new FormData()
    form.append('file', file)
    return request<Attachment>('POST', `/tickets/${ticketId}/attachments`, form)
  },
  deleteAttachment: (attachmentId: string) => request<void>('DELETE', `/attachments/${attachmentId}`),
  diskUsage: (boardId: string) => request<BoardDiskBreakdown>('GET', `/boards/${boardId}/disk-usage`),
  cleanUpAttachments: (boardId: string, olderThanDays: number | null) =>
    request<AttachmentCleanup>('POST', `/boards/${boardId}/attachments/cleanup`, { olderThanDays }),
  requestAgentCleanup: (boardId: string) => request<BoardSummary>('POST', `/boards/${boardId}/agent-cleanup`),
  addComment: (ticketId: string, body: string, pullRequest = false) =>
    request<Activity>('POST', `/tickets/${ticketId}/comments`, { body, pullRequest }),
  /** A local pull request (see `LocalPullRequest`), with its comments. */
  getLocalPullRequest: (boardId: string, number: number) =>
    request<LocalPullRequestDetail>('GET', `/boards/${boardId}/pull-requests/${number}`),
  localPullRequestDiff: (boardId: string, number: number) =>
    request<LocalPullRequestDiff>('GET', `/boards/${boardId}/pull-requests/${number}/diff`),
  localPullRequestCommits: (boardId: string, number: number) =>
    request<LocalCommit[]>('GET', `/boards/${boardId}/pull-requests/${number}/commits`),
  commentOnLocalPullRequest: (boardId: string, number: number, input: LocalPullRequestCommentInput) =>
    request<LocalPullRequestComment>('POST', `/boards/${boardId}/pull-requests/${number}/comments`, input),
  mergeLocalPullRequest: (boardId: string, number: number) =>
    request<LocalPullRequestDetail>('POST', `/boards/${boardId}/pull-requests/${number}/merge`),
  closeLocalPullRequest: (boardId: string, number: number) =>
    request<LocalPullRequestDetail>('POST', `/boards/${boardId}/pull-requests/${number}/close`),
  mergePlan: (boardId: string) => request<MergePlan>('GET', `/boards/${boardId}/merge-plan`),
  mergeRun: (boardId: string) => request<MergeRun | null>('GET', `/boards/${boardId}/merge-run`),
  startMergeRun: (boardId: string, method: MergeMethod) =>
    request<MergeRun>('POST', `/boards/${boardId}/merge-run`, { method }),
  overview: (days: OverviewRange) => request<Overview>('GET', `/overview${query({ days: String(days) })}`),
  overviewActivity: (days: OverviewRange, board?: string) =>
    request<OverviewActivity[]>('GET', `/overview/activity${query({ days: String(days), board })}`),
  hideAgents: (names: string[]) => request<void>('POST', '/overview/hidden-agents', { names }),
  showHiddenAgents: () => request<void>('DELETE', '/overview/hidden-agents'),
  appUpdate: () => request<AppUpdate>('GET', '/system/update'),
  claudeUsage: () => request<ClaudeUsage>('GET', '/system/claude-usage'),
  /** Sets how far agents may use the week, the current session or both before they claim no new tickets. */
  setUsageReserve: (reserve: SetUsageReserveInput) =>
    request<ClaudeUsage>('PUT', '/system/claude-usage/reserve', reserve),
  setAgentApiKey: (input: SetAgentApiKeyInput) => request<ClaudeUsage>('PUT', '/system/claude-usage/api-key', input),
  requestAppUpdate: () => request<AppUpdate>('POST', '/system/update'),
  cancelAppUpdate: () => request<AppUpdate>('DELETE', '/system/update'),
  guardrails: () => request<Guardrails>('GET', '/system/guardrails'),
  setGuardrails: (input: SetGuardrails) => request<Guardrails>('PUT', '/system/guardrails', input),
  limitHits: () => request<LimitHit[]>('GET', '/system/guardrails/hits?limit=50'),
  setup: () => request<SetupStatus>('GET', '/system/setup'),
  setGitHubToken: (token: string) => request<SetupStatus>('PUT', '/system/github-token', { token }),
  removeGitHubToken: () => request<SetupStatus>('DELETE', '/system/github-token'),
  requestAgentLogin: (kind: AgentLoginKind) => request<AgentHost>('POST', '/system/agents/login', { kind }),
  cancelAgentLogin: () => request<AgentHost>('DELETE', '/system/agents/login'),
  sendAgentLoginCode: (code: string) => request<AgentHost>('POST', '/system/agents/login/code', { code }),
  saveAgentApiKey: (key: string) => request<AgentHost>('PUT', '/system/agents/api-key', { key }),
  removeAgentApiKey: () => request<AgentHost>('DELETE', '/system/agents/api-key'),
  agentServices: () => request<AgentServices>('GET', '/system/agents/services'),
  setAgentsPaused: (paused: boolean) => request<AgentServices>('PUT', '/system/agents/services', { paused }),
  restartAgents: () => request<AgentServices>('PUT', '/system/agents/services', { paused: false, restart: true }),
}

export const errorMessage = (error: unknown) => (error instanceof Error ? error.message : 'Something went wrong')
