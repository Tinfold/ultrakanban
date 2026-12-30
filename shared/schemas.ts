import { z } from 'zod'
import {
  ACTIVITY_TYPES,
  AGENT_EFFORTS,
  AGENT_API_KEY_HINT,
  AGENT_API_KEY_PATTERN,
  AGENT_API_KEY_SOURCES,
  AGENT_LOGIN_KINDS,
  AGENT_MAX_CONCURRENCY,
  COLORS,
  GUARDRAIL_ENFORCEMENT_LEVELS,
  GUARDRAIL_HOST_KINDS,
  GUARDRAIL_PLATFORMS,
  HIT_LIMIT_SCOPES,
  HIT_LIMITS,
  LIMIT_HITS_MAX,
  MERGE_METHODS,
  DIFF_SIDES,
  LOCAL_PULL_REQUEST_STATES,
  OVERVIEW_RANGES,
  type OverviewRange,
  PLAN_GRANULARITIES,
  PLAN_MAX_TICKETS,
  PLAN_STATUSES,
  parseLocalPullRequestUrl,
  parsePullRequestUrl,
  PRIORITIES,
  PULL_REQUEST_STATES,
  REPEAT_MAX,
  REPEAT_UNITS,
  RUN_MAX_STEPS,
  RUN_MESSAGE_MAX,
  RUN_OUTCOMES,
  RUN_RECORDS_KEPT,
  TICKET_SIZES,
} from './domain.ts'
import { cronProblem, isTimeZone } from './repeat.ts'

const name = z.string().trim().min(1).max(200)
const color = z.enum(COLORS)
const priority = z.enum(PRIORITIES)
const position = z.int().min(0)
const version = z.int().min(1)
const wipLimit = z.int().min(1).nullable()
const isoDate = z.iso.date().nullable()
/** Either an entity id or its (case-insensitive) name. */
const ref = z.string().trim().min(1)
const githubPullRequestUrl = z
  .string()
  .trim()
  .refine(
    (url) => parsePullRequestUrl(url),
    'Must be a GitHub pull request URL, e.g. https://github.com/owner/repo/pull/123',
  )
/** A GitHub pull request, or a local one (see `LocalPullRequest`). */
const pullRequestUrl = z
  .string()
  .trim()
  .refine(
    (url) => parsePullRequestUrl(url) ?? parseLocalPullRequestUrl(url),
    'Must be a GitHub pull request URL, e.g. https://github.com/owner/repo/pull/123, or a local one, /b/<board>/pr/<number>',
  )
/** A branch name: letters, digits and `_./+-`, not starting with `-` or `.` (git checks the rest). */
const branch = z
  .string()
  .trim()
  .max(250)
  .regex(/^\w[\w./+-]*$/, 'Must be a branch name: letters, digits and _./+- only, starting with a letter or digit')
const githubRepo = z
  .string()
  .trim()
  .regex(/^[\w.-]+\/[\w.-]+$/, 'Must be a GitHub repository as owner/name')
  .nullable()
/** A git repository on the host: an absolute path, or one in the home directory (`~/...`). */
const localRepoPath = z
  .string()
  .trim()
  .max(1000)
  .regex(/^(\/|~\/)\S/, 'Must be an absolute path or one starting with ~/')
  .nullable()
const agentName = z
  .string()
  .trim()
  .regex(/^[\w.-]{1,64}$/, 'Use letters, digits, ".", "_" and "-" only')
  .nullable()
/** A Claude alias or model name, or another endpoint's: Ollama's have tags (`qwen3-coder:30b`), some a provider. */
const agentModel = z
  .string()
  .trim()
  .max(100)
  .regex(/^[\w.:[\]-]+(\/[\w.:[\]-]+)*$/, 'Use a model alias or name, e.g. opus, claude-opus-5-5 or qwen3-coder:30b')
  .nullable()
const agentEffort = z.enum(AGENT_EFFORTS).nullable()
const agentMaxTurns = z.int().min(1).max(10_000).nullable()
const agentMaxBuildGb = z.int().min(0).max(100_000).nullable()
const agentConcurrency = z.int().min(1).max(AGENT_MAX_CONCURRENCY).nullable()
const agentConflictConcurrency = z.int().min(0).max(AGENT_MAX_CONCURRENCY).nullable()
const archiveDoneDays = z.int().min(1).max(3650).nullable()
const ticketSize = z.enum(TICKET_SIZES)
const notifyUrl = z
  .string()
  .trim()
  .max(2000)
  .regex(/^https?:\/\/\S+$/, 'Must be an http(s) URL')
  .nullable()
/** Skips the merged-pull-request requirement of the board's done column. Meant for humans, not agents. */
const force = z.boolean().optional()

/** The board settings that creating and updating a board take alike. */
const boardSettings = {
  description: z.string().max(5000).optional(),
  githubRepo: githubRepo.optional(),
  localRepoPath: localRepoPath.optional(),
  agentEnabled: z.boolean().optional(),
  agentName: agentName.optional(),
  agentModel: agentModel.optional(),
  agentEffort: agentEffort.optional(),
  agentConcurrency: agentConcurrency.optional(),
  agentMaxTurns: agentMaxTurns.optional(),
  agentMaxBuildGb: agentMaxBuildGb.optional(),
  agentConflictConcurrency: agentConflictConcurrency.optional(),
  agentConflictModel: agentModel.optional(),
  agentConflictEffort: agentEffort.optional(),
  agentCiModel: agentModel.optional(),
  agentCiEffort: agentEffort.optional(),
  agentBacklog: z.boolean().optional(),
  agentAllSkills: z.boolean().optional(),
  agentDocker: z.boolean().optional(),
  autoMerge: z.boolean().optional(),
  ignoreBillingFailures: z.boolean().optional(),
  deleteMergedBranches: z.boolean().optional(),
  archiveDoneDays: archiveDoneDays.optional(),
  autoArchive: z.boolean().optional(),
  approvalSize: ticketSize.nullable().optional(),
  notifyUrl: notifyUrl.optional(),
}

export const createBoardSchema = z.object({
  name,
  columns: z.array(name).max(50).optional(),
  reviewColumn: ref.optional(),
  doneColumn: ref.optional(),
  ...boardSettings,
})

export const updateBoardSchema = z.object({
  name: name.optional(),
  reviewColumn: ref.nullable().optional(),
  doneColumn: ref.nullable().optional(),
  /** Archives the board, switching its agent off, or unarchives it (see `BoardSummary.archived`). */
  archived: z.boolean().optional(),
  ...boardSettings,
})

/** Creates a repository on GitHub and links it to the board. */
/** A local repository path to check, or to create a repository at (GET and POST /local-repository). */
export const localRepositorySchema = z.object({ path: localRepoPath.unwrap() })

export const createGitHubRepoSchema = z.object({
  /** User or organization to create it under; the server's GitHub account when omitted. */
  owner: z
    .string()
    .trim()
    .regex(/^[a-z\d](?:[a-z\d-]{0,38})$/i, 'Must be a GitHub user or organization name')
    .optional(),
  name: z
    .string()
    .trim()
    .regex(/^[\w.-]{1,100}$/, 'Use letters, digits, ".", "_" and "-" only')
    .refine((name) => name !== '.' && name !== '..', 'Not a valid repository name'),
  description: z.string().trim().max(350).optional(),
  private: z.boolean().default(true),
})

export const createColumnSchema = z.object({
  name,
  color: color.optional(),
  wipLimit: wipLimit.optional(),
  position: position.optional(),
})

export const updateColumnSchema = z.object({
  name: name.optional(),
  color: color.optional(),
  wipLimit: wipLimit.optional(),
})

export const moveColumnSchema = z.object({ position })

export const deleteColumnSchema = z.object({
  moveTicketsTo: ref.optional(),
  deleteTickets: z.enum(['true']).optional(),
})

export const createTagSchema = z.object({ name, color: color.optional() })

export const updateTagSchema = z.object({ name: name.optional(), color: color.optional() })

const epicDescription = z.string().max(100_000)

export const createEpicSchema = z.object({
  title: name,
  description: epicDescription.optional(),
  color: color.optional(),
})

export const updateEpicSchema = z.object({
  title: name.optional(),
  description: epicDescription.optional(),
  color: color.optional(),
})

const repeatCount = z.int().min(1).max(REPEAT_MAX)

/** A ticket's repeat setting as clients set it, always as a whole (see `Repeat`). */
const repeatSchema = z.object({
  schedule: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('interval'), every: repeatCount, unit: z.enum(REPEAT_UNITS) }),
    z.object({
      kind: z.literal('cron'),
      expression: z
        .string()
        .max(200)
        .trim()
        .overwrite((expression) => expression.replace(/\s+/g, ' '))
        .superRefine((expression, context) => {
          const message = cronProblem(expression)
          if (message) context.addIssue({ code: 'custom', message })
        }),
    }),
  ]),
  /** The server's own when left out. */
  timeZone: z
    .string()
    .refine(isTimeZone, {
      error: ({ input }) => `Unknown time zone "${String(input)}"; use an IANA name such as Europe/Berlin`,
    })
    .optional(),
  end: z
    .union([z.strictObject({ after: repeatCount }), z.strictObject({ on: z.iso.date() })], {
      error: `Must be { "after": <1 to ${REPEAT_MAX} repeats> }, { "on": "YYYY-MM-DD" } or null`,
    })
    .nullable()
    .optional(),
})

/** The fields that creating and updating a ticket take alike. */
const ticketFields = {
  description: z.string().max(100_000).optional(),
  priority: priority.optional(),
  tags: z.array(ref).max(50).optional(),
  assignee: name.nullable().optional(),
  dueDate: isoDate.optional(),
  agentEffort: agentEffort.optional(),
  agentModel: agentModel.optional(),
  agentDocker: z.boolean().nullable().optional(),
  noAutoMerge: z.boolean().optional(),
  agentUltracode: z.boolean().optional(),
  /** When it is sent back from the done column to be worked again; `null` when it doesn't repeat. */
  repeat: repeatSchema.nullable().optional(),
  pullRequest: pullRequestUrl.nullable().optional(),
}

export const createTicketSchema = z.object({
  title: name,
  column: ref.optional(),
  ...ticketFields,
  position: position.optional(),
  /** The ticket it is a sub-ticket of: its id or number (`12` or `#12`). */
  parent: ref.nullable().optional(),
  /** The epic it belongs to: its id or title. An unknown title creates the epic. */
  epic: ref.nullable().optional(),
  force,
})

/** A sub-ticket of the ticket in the path (POST /tickets/:id/children). */
export const createSubticketSchema = createTicketSchema.omit({ parent: true })

export const updateTicketSchema = z.object({
  title: name.optional(),
  ...ticketFields,
  /** Makes it a sub-ticket of another ticket (its id or number), or with `null` a ticket of its own again. */
  parent: ref.nullable().optional(),
  /** Puts it in an epic (its id or title; an unknown title creates the epic), or with `null` takes it out of one. */
  epic: ref.nullable().optional(),
  ifVersion: version.optional(),
})

/** Checks off (or with `checked: false` unchecks) one checklist item of a ticket's description. */
export const checkItemSchema = z.object({
  checked: z.boolean().default(true),
  ifVersion: version.optional(),
})

export const moveTicketSchema = z.object({
  column: ref,
  position: position.optional(),
  ifVersion: version.optional(),
  force,
})

/**
 * Changes several tickets of a board at once, all or nothing: moves them (appended, in the order given), sets their
 * priority, adds and removes tags, puts them in an epic (`null` takes them out of theirs), or deletes them.
 */
export const bulkTicketsSchema = z
  .object({
    tickets: z.array(ref).min(1).max(500),
    moveTo: ref.optional(),
    force,
    priority: priority.optional(),
    addTags: z.array(ref).max(50).optional(),
    removeTags: z.array(ref).max(50).optional(),
    epic: ref.nullable().optional(),
    /** The model and effort the board's agent works them with; `null` follows the board's setting. */
    agentModel: agentModel.optional(),
    agentEffort: agentEffort.optional(),
    /** Archives or unarchives them (see `Ticket.archived`), after any move. */
    archived: z.boolean().optional(),
    delete: z.literal(true).optional(),
  })
  .refine(
    (input) =>
      input.moveTo ||
      input.priority ||
      input.addTags?.length ||
      input.removeTags?.length ||
      input.epic !== undefined ||
      input.agentModel !== undefined ||
      input.agentEffort !== undefined ||
      input.archived !== undefined ||
      input.delete,
    {
      message:
        'Say what to do: moveTo, priority, addTags, removeTags, epic, agentModel, agentEffort, archived or delete',
    },
  )
  .refine(
    (input) =>
      !input.delete ||
      !(
        input.moveTo ||
        input.priority ||
        input.addTags ||
        input.removeTags ||
        input.epic !== undefined ||
        input.agentModel !== undefined ||
        input.agentEffort !== undefined ||
        input.archived !== undefined
      ),
    { message: 'delete cannot be combined with other changes' },
  )

export const archiveTicketSchema = z.object({ ifVersion: version.optional() })

export const submitForReviewSchema = z.object({
  agent: name,
  /** Left out for a question (tagged `question`) or a repeating ticket with only a `comment` as its result. */
  pullRequest: pullRequestUrl.optional(),
  /** Markdown summary posted as a comment, e.g. what changed and how it was verified, or a question's answer. */
  comment: z.string().trim().min(1).max(20_000).optional(),
  ifVersion: version.optional(),
})

/** The plan an agent posts when it starts a ticket, with its size estimate (POST /tickets/:id/plan). */
export const postPlanSchema = z.object({
  agent: name,
  estimate: ticketSize,
  /** Markdown: what it will change and how, in a few lines. */
  plan: z.string().trim().min(1).max(20_000),
})

/** Approves the plan of a ticket that waits for approval (POST /tickets/:id/approve). */
export const approvePlanSchema = z.object({
  ifVersion: version.optional(),
})

export const claimTicketSchema = z.object({
  agent: name,
  moveTo: ref.optional(),
  ifVersion: version.optional(),
})

export const releaseTicketSchema = z.object({
  agent: name,
  moveTo: ref.optional(),
  force: z.boolean().optional(),
})

export const releaseIdleSchema = z.object({
  moveTo: ref,
})

export const claimNextSchema = z.object({
  agent: name,
  column: ref,
  tags: z.array(ref).optional(),
  moveTo: ref.optional(),
  /** Models the agent can't run now, having run out of their own usage limit: tickets on them are skipped. */
  skipModels: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
})

/** The agent loop saying why it takes no ticket on a board although it could ask for one; null when it does again. */
export const claimErrorSchema = z.object({ message: z.string().trim().min(1).max(1000).nullable() })

export const mergeRunSchema = z.object({ method: z.enum(MERGE_METHODS) })

export const mergeTicketSchema = z.object({ method: z.enum(MERGE_METHODS).optional() })

/**
 * The agent supervisor reporting Claude usage: the answer of Claude's usage endpoint as it is (`usage`), or why it
 * couldn't get one (`error`).
 */
export const reportClaudeUsageSchema = z.object({
  plan: z.string().trim().max(100).nullable().optional(),
  usage: z.record(z.string(), z.unknown()).optional(),
  error: z.string().trim().max(4000).nullable().optional(),
})

const reservePercent = z.int().min(1).max(100).nullable()

/**
 * Setting the usage reserve (see `ClaudeUsageReserve`): a whole percent of the week or of the current session, or `null`
 * for off, and whether agents may spend usage credits. One left out stays as it is.
 */
export const setUsageReserveSchema = z
  .object({ week: reservePercent.optional(), session: reservePercent.optional(), usageCredits: z.boolean().optional() })
  .refine((input) => input.week !== undefined || input.session !== undefined || input.usageCredits !== undefined, {
    message: 'Say what to set: week, session or usageCredits',
  })

const dollars = z.number().positive().max(100_000)

/**
 * Setting what agents do once Claude usage runs out (see `AgentApiKey`): whether they go on on their API key, and what a
 * run and a calendar month on it may spend (`null` for no monthly cap). One left out stays as it is.
 */
export const setAgentApiKeySchema = z
  .object({
    enabled: z.boolean().optional(),
    runBudgetUsd: dollars.optional(),
    monthlyBudgetUsd: dollars.nullable().optional(),
  })
  .refine((input) => Object.values(input).some((value) => value !== undefined), {
    message: 'Say what to set: enabled, runBudgetUsd or monthlyBudgetUsd',
  })

const bytes = z.number().int().nonnegative()

/** The agent supervisor reporting the disk space of each board's agent folder, in bytes (see `AgentDiskUsage`). */
export const reportDiskUsageSchema = z.object({
  boards: z
    .array(z.object({ boardId: z.string().trim().min(1).max(100), repo: bytes, worktrees: bytes, state: bytes }))
    .max(10_000),
})

/** Deleting the attachments of a board's finished tickets, optionally only those uploaded more than `olderThanDays` ago. */
export const attachmentCleanupSchema = z.object({
  olderThanDays: z.int().min(1).max(3650).nullable().optional(),
})

/** The agent supervisor checking in, and reporting on an update it is doing. */
export const reportAppUpdateSchema = z.object({
  state: z.enum(['running', 'done', 'failed']).optional(),
  message: z.string().trim().max(4000).nullable().optional(),
  version: z.string().trim().max(300).nullable().optional(),
  behind: z.int().min(0).nullable().optional(),
  ahead: z.int().min(0).nullable().optional(),
  commit: z
    .string()
    .trim()
    .regex(/^[0-9a-f]{7,64}$/)
    .nullable()
    .optional(),
})

/** A GitHub token for the board, set on the Setup page. */
export const setGitHubTokenSchema = z.object({ token: z.string().trim().min(1).max(500) })

/** The agent supervisor checking in with where it runs and the agents' logins (see `AgentHost`). */
export const reportAgentHostSchema = z.object({
  runsIn: z.enum(['machine', 'container']),
  githubLogin: z.string().trim().max(100).nullable().optional(),
  claudeAccount: z.string().trim().max(300).nullable().optional(),
  gitIdentity: z.string().trim().max(300).nullable().optional(),
  /** Whether the agents have an API key, and where it is from; never the key itself. */
  apiKey: z.boolean().optional(),
  apiKeySource: z.enum(AGENT_API_KEY_SOURCES).nullable().optional(),
})

/** An API key for the agents (see `AgentApiKeyChange`). */
export const saveAgentApiKeySchema = z.object({
  key: z.string().trim().max(500).regex(AGENT_API_KEY_PATTERN, AGENT_API_KEY_HINT),
})

/** The agent supervisor reporting how saving or removing the API key it took went. */
export const reportAgentApiKeySchema = z.object({
  state: z.enum(['done', 'failed']),
  message: z.string().trim().max(1000).nullable().optional(),
})

/** Switching every board's agents off or on again (see `AgentServices`). */
export const setAgentServicesSchema = z.object({
  paused: z.boolean(),
  /** Switching on: restart the loops that run, too, rather than only starting the ones that don't. */
  restart: z.boolean().optional(),
})

/** The agent supervisor reporting the boards whose loop runs. */
export const reportAgentServicesSchema = z.object({
  running: z.array(z.string().trim().min(1).max(100)).max(10_000),
  /** The switch's `changedAt` it saw to. */
  handledAt: z.string().max(100).nullable().optional(),
})

// The least memory and processes claude itself starts with; what is above the machine's totals is refused by the store.
const guardrailLimits = {
  memoryMaxBytes: bytes
    .min(512 * 1024 * 1024)
    .nullable()
    .optional(),
  swapMaxBytes: bytes.nullable().optional(),
  cpuCores: z.number().min(0.1).max(10_000).nullable().optional(),
  tasksMax: z.int().min(64).max(4_194_304).nullable().optional(),
}

/** Changing the hardware limits for agent runs (see `GuardrailSettings`): null is the default, for a run no limit. */
export const setGuardrailsSchema = z.strictObject({
  ...guardrailLimits,
  perRun: z.strictObject(guardrailLimits).nullable().optional(),
  minFreeDiskBytes: bytes.nullable().optional(),
  maxParallelRuns: z.int().min(1).max(1000).nullable().optional(),
  /** Back to all defaults, before the other changes. */
  reset: z.boolean().optional(),
})

const guardrailEnforcement = z
  .object({
    level: z.enum(GUARDRAIL_ENFORCEMENT_LEVELS),
    reason: z.string().trim().max(1000).nullable().default(null),
  })
  .optional()

const limitsInEffect = z.object({
  memoryMaxBytes: bytes.nullable().default(null),
  memoryHighBytes: bytes.nullable().default(null),
  swapMaxBytes: bytes.nullable().default(null),
  cpuCores: z.number().nonnegative().nullable().default(null),
  tasksMax: bytes.nullable().default(null),
})

/** The agent supervisor reporting its machine, the limits on agent runs there and what they use (see `Guardrails`). */
export const reportGuardrailsSchema = z.object({
  host: z
    .object({
      platform: z.enum(GUARDRAIL_PLATFORMS),
      kind: z.enum(GUARDRAIL_HOST_KINDS),
      memoryBytes: bytes,
      swapBytes: bytes,
      cpuCores: z.number().positive(),
      diskBytes: bytes,
      diskFreeBytes: bytes,
    })
    .optional(),
  supported: z.boolean().optional(),
  unsupportedReason: z.string().trim().min(1).max(1000).nullable().optional(),
  enforcement: z
    .object({
      memoryMaxBytes: guardrailEnforcement,
      swapMaxBytes: guardrailEnforcement,
      cpuCores: guardrailEnforcement,
      tasksMax: guardrailEnforcement,
      perRun: guardrailEnforcement,
      minFreeDiskBytes: guardrailEnforcement,
      maxParallelRuns: guardrailEnforcement,
    })
    .optional(),
  inEffect: limitsInEffect.nullable().optional(),
  overrides: z.array(z.string().min(1).max(4096)).max(1000).optional(),
  unmanaged: z
    .array(limitsInEffect.extend({ unit: z.string().trim().min(1).max(300), memoryBytes: bytes }))
    .max(1000)
    .optional(),
  usage: z
    .object({
      memoryBytes: bytes,
      swapBytes: bytes,
      cpuCores: z.number().nonnegative(),
      tasks: bytes,
      runs: bytes,
    })
    .nullable()
    .optional(),
})

/** Asking the agent supervisor to run a login. */
export const requestAgentLoginSchema = z.object({ kind: z.enum(AGENT_LOGIN_KINDS) })

/** The code Claude's sign-in page shows, pasted on the Setup page for the supervisor's `claude auth login`. */
export const agentLoginCodeSchema = z.object({ code: z.string().trim().min(1).max(1000) })

/** The agent supervisor reporting on a login it runs. */
export const reportAgentLoginSchema = z.object({
  state: z.enum(['waiting', 'checking', 'done', 'failed']),
  url: z.url().max(2000).nullable().optional(),
  userCode: z.string().trim().max(100).nullable().optional(),
  message: z.string().trim().max(4000).nullable().optional(),
})

const tokens = z.int().min(0)
const cost = z.number().min(0).nullable().default(null)

const tokenCounts = {
  inputTokens: tokens,
  outputTokens: tokens,
  cacheReadTokens: tokens.default(0),
  cacheWriteTokens: tokens.default(0),
  costUsd: cost,
}

/** Tokens an agent run used on a ticket or board, e.g. from the result of `claude -p --output-format stream-json`. */
export const recordUsageSchema = z.object({
  agent: name,
  ...tokenCounts,
  durationMs: tokens.nullable().default(null),
  /** Whether the run went on the agents' API key (see `AgentApiKey`). */
  apiKey: z.boolean().default(false),
  /** The same split by the models the run called (claude's `modelUsage`), one entry per model. */
  models: z
    .array(z.object({ model: name, ...tokenCounts }))
    .max(50)
    .refine((models) => new Set(models.map((entry) => entry.model)).size === models.length, 'Models must be unique')
    .default([]),
})

/**
 * A string of at most `max` characters, longer ones clipped and ended with "…" rather than turned down: a run's
 * record shouldn't be lost over a long message.
 */
const clipped = (max: number) =>
  z.string().transform((text) => (text.length > max ? `${text.slice(0, max - 1)}…` : text))

/** An agent run's tool calls (see `RunStep`), at most `RUN_MAX_STEPS`: a long run sends its first and last ones. */
const runSteps = z
  .array(
    z.object({
      tool: z.string().trim().min(1).max(200),
      summary: clipped(300).default(''),
      error: z.boolean().default(false),
    }),
  )
  .max(RUN_MAX_STEPS)

/** How many tool calls a long run left out between its first and last ones, and where. */
const omittedSteps = z.object({ after: z.int().min(0), count: z.int().min(1) }).nullable()

const stepsFit = (run: { steps?: unknown[]; omittedSteps?: { after: number } | null }) =>
  !run.omittedSteps || run.omittedSteps.after <= (run.steps?.length ?? 0)
const omittedStepsMessage = 'omittedSteps.after must be at most the number of steps'

/** What an agent run on a ticket did and how it ended (see `RunRecord`). */
export const recordRunSchema = z
  .object({
    agent: name,
    outcome: z.enum(RUN_OUTCOMES),
    exitCode: z.int().nullable().default(null),
    durationMs: tokens.nullable().default(null),
    turns: tokens.nullable().default(null),
    tokens: tokens.nullable().default(null),
    costUsd: cost,
    apiKey: z.boolean().default(false),
    message: clipped(RUN_MESSAGE_MAX).default(''),
    steps: runSteps.default([]),
    omittedSteps: omittedSteps.default(null),
  })
  .refine(stepsFit, omittedStepsMessage)

/** What the run working a ticket is doing, so far (see `AgentRun` and `LiveRun`). */
export const heartbeatSchema = z
  .object({
    step: z.string().trim().max(200).optional(),
    tokens: z.int().min(0).optional(),
    steps: runSteps.optional(),
    omittedSteps: omittedSteps.optional(),
  })
  .refine(stepsFit, omittedStepsMessage)

export const listRunsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(RUN_RECORDS_KEPT).default(20),
})

/** The agent loop reporting that a run on the ticket hit a hardware limit (see `LimitHit`). */
export const recordLimitHitSchema = z.object({
  agent: name,
  run: name,
  limit: z.enum(HIT_LIMITS),
  scope: z.enum(HIT_LIMIT_SCOPES),
  value: bytes,
  process: name.nullable().default(null),
})

export const listLimitHitsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(LIMIT_HITS_MAX).default(50),
})

export const commentSchema = z.object({
  body: z.string().trim().min(1).max(20_000),
  /** Also post it on the ticket's pull request. */
  pullRequest: z.boolean().optional(),
  /** Also sends the board's notification (its `notifyUrl`): the comment needs a person, e.g. CI didn't run. */
  notify: z.boolean().optional(),
})

/** Opens a local pull request for a ticket (POST /tickets/:id/local-pull-request). */
export const openLocalPullRequestSchema = z.object({
  /** The branch to merge. */
  head: branch,
  /** The branch to merge it into; the local repository's default branch (its `HEAD`) when left out. */
  base: branch.optional(),
  /** The ticket's title when left out. */
  title: z.string().trim().min(1).max(300).optional(),
  body: z.string().trim().max(60_000).default(''),
})

export const listLocalPullRequestsQuerySchema = z.object({
  state: z.enum(LOCAL_PULL_REQUEST_STATES).optional(),
})

/** A comment on a local pull request: on the whole of it, or inline with `path` and `line` (and `side`). */
export const localPullRequestCommentSchema = z
  .object({
    body: z.string().trim().min(1).max(20_000),
    path: z.string().trim().min(1).max(1000).optional(),
    line: z.int().min(1).optional(),
    /** Which version of the file `line` is numbered in: `right` (the head's, the default) or `left` (the base's). */
    side: z.enum(DIFF_SIDES).optional(),
  })
  .refine((input) => (input.path === undefined) === (input.line === undefined), {
    message: 'An inline comment needs both path and line',
  })
  .refine((input) => input.side === undefined || input.line !== undefined, {
    message: 'side goes with path and line',
  })

export const listTicketsQuerySchema = z.object({
  column: ref.optional(),
  assignee: name.optional(),
  unassigned: z.stringbool().optional(),
  tag: z.array(ref).optional(),
  priority: z.array(priority).optional(),
  /** An epic's id or title, or `none` for tickets in no epic. */
  epic: ref.optional(),
  q: z.string().trim().min(1).optional(),
  /** List `CompactTicket`s. */
  compact: z.stringbool().optional(),
})

/** What is known of a ticket about to be created, to suggest a model and effort for it. */
export const agentSuggestionQuerySchema = z.object({
  title: z.string().max(500).default(''),
  /** Its tags, by id or name; ones the board doesn't have are ignored. */
  tag: z.array(z.string().max(100)).max(50).default([]),
  /** How many checklist steps its description has; leave it out when unknown. */
  steps: z.coerce.number().int().min(0).max(1000).optional(),
  /** The size its agent estimated it at in its plan; leave it out before it posted one. */
  estimate: ticketSize.optional(),
})

export const boardDetailQuerySchema = z.object({
  archived: z.stringbool().default(false),
  /** List the tickets as `CompactTicket`s. */
  compact: z.stringbool().default(false),
})

export const listActivityQuerySchema = z.object({
  /** Only entries newer than this one (activity ids only grow). */
  afterId: z.coerce.number().int().min(0).optional(),
  type: z.array(z.enum(ACTIVITY_TYPES)).optional(),
})

export const overviewQuerySchema = z.object({
  days: z
    .enum(OVERVIEW_RANGES.map(String) as [`${OverviewRange}`])
    .default('14')
    .transform((days) => Number(days) as OverviewRange),
})

export const overviewActivityQuerySchema = overviewQuerySchema.extend({
  /** Only this board's activity. */
  board: z.string().min(1).optional(),
})

export const hideAgentsSchema = z.object({ names: z.array(name).min(1).max(100) })

/** A key that names an epic or ticket within a plan, e.g. `T1` or `E2`. */
const planKey = z
  .string()
  .trim()
  .regex(/^[A-Za-z][\w.-]{0,31}$/, 'Use a short key: a letter, then letters, digits, "_", "." or "-", e.g. T1 or E2')
/** What a plan ticket waits for: another of the plan's tickets by key, or one already on the board as `#12`. */
const planBlocker = z
  .string()
  .trim()
  .regex(/^(?:[A-Za-z][\w.-]{0,31}|#\d+)$/, "Name a blocker by the plan ticket's key (T1) or a board ticket's #number")

const planEpicSchema = z.object({
  key: planKey,
  title: name,
  description: z.string().max(20_000).default(''),
  color: color.nullable().default(null),
})

const planTagSchema = z.object({ name, color: color.nullable().default(null) })

const planTicketSchema = z.object({
  key: planKey,
  title: name,
  description: z.string().max(50_000).default(''),
  priority: priority.default('none'),
  tags: z.array(name).max(20).default([]),
  /** The key of one of the plan's epics, or the title of one of the board's. */
  epic: z.string().trim().min(1).max(200).nullable().default(null),
  /** The key of the plan's ticket it is a sub-ticket of. */
  parent: planKey.nullable().default(null),
  blockedBy: z.array(planBlocker).max(50).default([]),
  estimate: ticketSize.nullable().default(null),
  agentModel: agentModel.default(null),
  agentEffort: agentEffort.default(null),
  repeat: repeatSchema.nullable().default(null),
})

/** What a plan revision proposes (see `PlanProposal`). */
export const planProposalSchema = z.object({
  epics: z.array(planEpicSchema).max(30).default([]),
  tags: z.array(planTagSchema).max(50).default([]),
  tickets: z.array(planTicketSchema).min(1, 'A plan proposes at least one ticket').max(PLAN_MAX_TICKETS),
  questions: z.array(z.string().trim().min(1).max(2000)).max(30).default([]),
})

const planGoal = z.string().max(100_000)

/** A new plan (POST /boards/:id/plans): its agent drafts the first revision. */
export const createPlanSchema = z.object({
  title: name,
  goal: planGoal.default(''),
  granularity: z.enum(PLAN_GRANULARITIES).default('balanced'),
  /** The column its tickets go to once approved: an id or name; the board's first column when left out. */
  targetColumn: ref.nullable().optional(),
  agentModel: agentModel.optional(),
  agentEffort: agentEffort.optional(),
})

export const updatePlanSchema = z.object({
  title: name.optional(),
  goal: planGoal.optional(),
  granularity: z.enum(PLAN_GRANULARITIES).optional(),
  targetColumn: ref.nullable().optional(),
  agentModel: agentModel.optional(),
  agentEffort: agentEffort.optional(),
})

export const listPlansQuerySchema = z.object({
  status: z.array(z.enum(PLAN_STATUSES)).optional(),
})

/** An agent taking a plan to write its next revision (POST /plans/:id/claim, or claim-next for the board's loop). */
export const claimPlanSchema = z.object({ agent: name })

/** What the run working on a plan is doing (POST /plans/:id/heartbeat). */
export const planHeartbeatSchema = z.object({
  step: z.string().trim().max(200).optional(),
  tokens: z.int().min(0).optional(),
})

/**
 * The run working on a plan letting go of it without a revision (DELETE /plans/:id/claim). With an `error`, the run
 * failed: it counts towards `PLAN_MAX_ATTEMPTS`, and the next run waits a little longer.
 */
export const releasePlanSchema = z.object({
  error: z.string().trim().min(1).max(4000).nullable().optional(),
})

/** A new revision of a plan, from the agent working on it (POST /plans/:id/revisions). */
export const postPlanRevisionSchema = z.object({
  agent: name.optional(),
  /** Markdown: the plan as people read and comment on it. */
  body: z.string().trim().min(1).max(200_000),
  proposal: planProposalSchema,
  /** What changed since the last revision and why; for the first, a line on the approach. */
  summary: z.string().trim().max(20_000).default(''),
  /** Answers to comments, posted as replies in their threads; `resolve` marks the thread resolved. */
  replies: z
    .array(
      z.object({
        comment: z.string().trim().min(1).max(100),
        body: z.string().trim().min(1).max(20_000),
        resolve: z.boolean().default(false),
      }),
    )
    .max(200)
    .default([]),
})

export const planAnchorSchema = z
  .object({
    startLine: z.int().min(1),
    endLine: z.int().min(1),
    quote: z.string().max(2000).default(''),
  })
  .refine((anchor) => anchor.startLine <= anchor.endLine, { message: 'startLine must not be after endLine' })

/** A comment on a plan: on the whole of it, on lines of a revision (`anchor`), or on a proposed item (`itemKey`). */
export const planCommentSchema = z
  .object({
    body: z.string().trim().min(1).max(20_000),
    /** The revision it is on; the latest when left out. */
    revision: z.int().min(1).optional(),
    /** The id of the comment it replies to. */
    parent: z.string().trim().min(1).max(100).optional(),
    anchor: planAnchorSchema.optional(),
    itemKey: planKey.optional(),
    /** Keep it as a draft only its author sees, until they send their feedback (POST /plans/:id/feedback). */
    pending: z.boolean().default(false),
  })
  .refine((input) => !(input.parent && (input.anchor || input.itemKey)), {
    message: 'A reply goes where the comment it replies to is: leave out anchor and itemKey',
  })

/** Edits a comment's body (its author, while pending), or resolves or reopens its thread. */
export const updatePlanCommentSchema = z
  .object({ body: z.string().trim().min(1).max(20_000).optional(), resolved: z.boolean().optional() })
  .refine((input) => input.body !== undefined || input.resolved !== undefined, {
    message: 'Say what to change: body or resolved',
  })

/** Sends the actor's pending comments to the agent, with an overall comment if given (POST /plans/:id/feedback). */
export const sendPlanFeedbackSchema = z.object({ body: z.string().trim().max(20_000).optional() })

/** Approves a plan's latest revision, creating what it proposes (POST /plans/:id/approve). */
export const applyPlanSchema = z.object({
  /** The revision being approved: refused with 409 `plan_changed` if a newer one came in meanwhile. */
  revision: z.int().min(1).optional(),
  /** The column its tickets go to; the plan's `targetColumnId` (or the board's first column) when left out. */
  column: ref.optional(),
  /** Keys of proposed tickets not to create; references to them are dropped. */
  exclude: z.array(planKey).max(PLAN_MAX_TICKETS).default([]),
})

export const BOARD_EXPORT_FORMAT = 'ultrakanban/board@1'

export const boardExportSchema = z.object({
  format: z.literal(BOARD_EXPORT_FORMAT),
  board: z.object({
    name,
    description: z.string().max(5000).default(''),
    reviewColumn: name.nullable().default(null),
    doneColumn: name.nullable().default(null),
    /** Null, so never, in exports from before they had it: importing one doesn't turn archiving on. */
    archiveDoneDays: archiveDoneDays.default(null),
    autoArchive: z.boolean().default(true),
  }),
  columns: z.array(z.object({ name, color: color.default('gray'), wipLimit: wipLimit.default(null) })),
  tags: z.array(z.object({ name, color: color.default('gray') })),
  epics: z
    .array(z.object({ title: name, description: z.string().default(''), color: color.default('gray') }))
    .default([]),
  tickets: z.array(
    z.object({
      title: name,
      description: z.string().default(''),
      column: name,
      priority: priority.default('none'),
      tags: z.array(name).default([]),
      assignee: name.nullable().default(null),
      dueDate: isoDate.default(null),
      agentEffort: agentEffort.default(null),
      agentModel: agentModel.default(null),
      agentDocker: z.boolean().nullable().default(null),
      noAutoMerge: z.boolean().default(false),
      agentUltracode: z.boolean().default(false),
      /** With how many times it was sent back, so that a repeat that has ended stays so. */
      repeat: repeatSchema
        .extend({ runs: z.int().min(0).default(0) })
        .nullable()
        .default(null),
      archived: z.boolean().default(false),
      pullRequest: z
        .object({
          // Local pull requests live on the board they were opened on, and aren't exported (see exportBoard).
          url: githubPullRequestUrl,
          state: z.enum(PULL_REQUEST_STATES).default('unknown'),
          title: z.string().nullable().default(null),
        })
        .nullable()
        .default(null),
      comments: z.array(z.object({ actor: name, body: z.string().min(1), createdAt: z.iso.datetime() })).default([]),
      /** Index in `tickets` of the ticket it is a sub-ticket of. */
      parent: z.number().int().min(0).nullable().default(null),
      /** Index in `epics` of the epic it belongs to. */
      epic: z.number().int().min(0).nullable().default(null),
    }),
  ),
})

export type CreateBoardInput = z.input<typeof createBoardSchema>
export type UpdateBoardInput = z.input<typeof updateBoardSchema>
export type CreateGitHubRepoInput = z.input<typeof createGitHubRepoSchema>
export type LocalRepositoryInput = z.input<typeof localRepositorySchema>
export type CreateColumnInput = z.input<typeof createColumnSchema>
export type UpdateColumnInput = z.input<typeof updateColumnSchema>
export type CreateTagInput = z.input<typeof createTagSchema>
export type UpdateTagInput = z.input<typeof updateTagSchema>
export type CreateEpicInput = z.input<typeof createEpicSchema>
export type UpdateEpicInput = z.input<typeof updateEpicSchema>
export type CreateTicketInput = z.input<typeof createTicketSchema>
export type UpdateTicketInput = z.input<typeof updateTicketSchema>
export type CheckItemInput = z.input<typeof checkItemSchema>
export type MoveTicketInput = z.input<typeof moveTicketSchema>
export type BulkTicketsInput = z.input<typeof bulkTicketsSchema>
export type ClaimTicketInput = z.input<typeof claimTicketSchema>
export type ReleaseTicketInput = z.input<typeof releaseTicketSchema>
export type HeartbeatInput = z.output<typeof heartbeatSchema>
export type ReleaseIdleInput = z.input<typeof releaseIdleSchema>
export type SubmitForReviewInput = z.input<typeof submitForReviewSchema>
export type ReportAppUpdateInput = z.input<typeof reportAppUpdateSchema>
export type ReportClaudeUsageInput = z.input<typeof reportClaudeUsageSchema>
export type SetUsageReserveInput = z.input<typeof setUsageReserveSchema>
export type SetAgentApiKeyInput = z.input<typeof setAgentApiKeySchema>
export type ReportDiskUsageInput = z.input<typeof reportDiskUsageSchema>
export type AttachmentCleanupInput = z.input<typeof attachmentCleanupSchema>
export type ReportAgentApiKeyInput = z.input<typeof reportAgentApiKeySchema>
export type ReportAgentHostInput = z.input<typeof reportAgentHostSchema>
export type ReportAgentLoginInput = z.input<typeof reportAgentLoginSchema>
export type ReportAgentServicesInput = z.input<typeof reportAgentServicesSchema>
export type SetGuardrails = z.output<typeof setGuardrailsSchema>
export type ReportGuardrails = z.output<typeof reportGuardrailsSchema>
export type PostPlanInput = z.input<typeof postPlanSchema>
export type ApprovePlanInput = z.input<typeof approvePlanSchema>
export type ClaimNextInput = z.input<typeof claimNextSchema>
export type LocalPullRequestCommentInput = z.output<typeof localPullRequestCommentSchema>
export type ListTicketsQuery = z.output<typeof listTicketsQuerySchema>
export type ListActivityQuery = z.output<typeof listActivityQuerySchema>
export type AgentSuggestionQuery = z.output<typeof agentSuggestionQuerySchema>
export type RecordUsage = z.output<typeof recordUsageSchema>
export type RecordLimitHit = z.output<typeof recordLimitHitSchema>
export type RecordRun = z.output<typeof recordRunSchema>
export type BoardExport = z.output<typeof boardExportSchema>
export type CreatePlanInput = z.input<typeof createPlanSchema>
export type UpdatePlanInput = z.input<typeof updatePlanSchema>
export type PostPlanRevisionInput = z.input<typeof postPlanRevisionSchema>
export type PlanCommentInput = z.input<typeof planCommentSchema>
export type UpdatePlanCommentInput = z.input<typeof updatePlanCommentSchema>
export type ApplyPlanInput = z.input<typeof applyPlanSchema>
