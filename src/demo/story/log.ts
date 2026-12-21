import {
  type Activity,
  type Attachment,
  type CheckStatus,
  type FailingCheck,
  JEV_AGENT,
  JEV_INPUT_USD_PER_MILLION,
  type LiveRun,
  type ModelUsage,
  type Priority,
  type PullRequest,
  type RoutingPick,
  type RoutingSource,
  type RunOutcome,
  type RunRecord,
  type RunStep,
  type TicketSize,
  type TokenCounts,
  totalTokens,
} from '@shared/domain'
import { parseChecklist, setChecklistItem } from '@shared/checklist'
import { pullRequest, runRecord } from '../mock/builders.ts'
import { PERSON } from './ids.ts'

/*
 * The story is a log: what happened to every ticket, and when. A moment is that log read up to a minute, so whatever
 * two screens show of a ticket comes from the same entries, and nothing is written down twice.
 */

/** The agents, by what their runs cost per million weighted tokens (see `TOKEN_WEIGHTS`). */
export const WORKERS = {
  opus: { name: 'claude/opus/high', model: 'opus', effort: 'high', billed: 'claude-opus-5-5', rate: 5 },
  sonnet: { name: 'claude/sonnet/medium', model: 'sonnet', effort: 'medium', billed: 'claude-sonnet-5-5', rate: 3 },
  haiku: { name: 'claude/haiku/low', model: 'haiku', effort: 'low', billed: 'claude-haiku-5-5', rate: 1 },
  codex: { name: 'codex', model: null, effort: null, billed: 'gpt-5.1-codex', rate: 1.4 },
} as const
export type Worker = keyof typeof WORKERS
/** An agent the boards' own loops run. */
export type LoopWorker = Exclude<Worker, 'codex'>

export interface RunSpec {
  minutes: number
  /** In US dollars, to the cent. */
  cost: number
  turns: number
  message?: string
  outcome?: RunOutcome
  exitCode?: number
  /** Its tool calls; left out, they follow from the ticket's files. */
  steps?: RunStep[]
}

/** Something that happened to a ticket, at a minute of the story's clock. Agents' entries are by the ticket's own. */
export type Happening = { at: number } & (
  | { do: 'move'; to: string }
  | { do: 'claim' }
  | { do: 'run'; run: RunSpec }
  | { do: 'plan'; body: string; held?: boolean }
  | { do: 'approve' }
  | { do: 'comment'; body: string; by?: string }
  | { do: 'attach'; filename: string; url: string; size: number }
  | { do: 'open' }
  | { do: 'checks'; status: CheckStatus; failing?: Omit<FailingCheck, 'url'>[] }
  | { do: 'conflict'; found: boolean }
  | { do: 'merge'; by?: string }
  | { do: 'giveUp' }
)

export interface StoryTicket {
  id: string
  board: string
  number: number
  title: string
  description: string
  /** Where it was created. */
  column: string
  createdAt: number
  createdBy?: string
  tags?: string[]
  epic?: string
  priority?: Priority
  /** Days from today; negative when it is overdue. */
  due?: number
  parent?: string
  size?: TicketSize
  noAutoMerge?: boolean
  /** The model and effort set on the ticket itself, which win over any routing. */
  own?: LoopWorker
  /** Jev's pick and its confidence. Below the board's threshold it isn't used. */
  jev?: readonly [LoopWorker, number]
  /** What similar tickets suggest. */
  history?: LoopWorker
  /** The board's default, for when nothing else picks. */
  fallback: LoopWorker
  /** Codex works it, outside the board's agent loop. */
  codex?: boolean
  branch: string
  /** The branch its pull request goes to, when that isn't `main`. */
  base?: string
  /** What its agent works on, the most important first. */
  files: string[]
  log: Happening[]
}

/** The confidence from which the boards use Jev's pick. */
export const JEV_THRESHOLD = 0.7

/** Who works a ticket and what picked them, as the server routes a claim. */
export function routeOf(ticket: StoryTicket): { source: RoutingSource | null; worker: Worker } {
  if (ticket.codex) return { source: null, worker: 'codex' }
  if (ticket.own) return { source: 'ticket', worker: ticket.own }
  if (ticket.jev && ticket.jev[1] >= JEV_THRESHOLD) return { source: 'jev', worker: ticket.jev[0] }
  if (ticket.history) return { source: 'history', worker: ticket.history }
  return { source: 'default', worker: ticket.fallback }
}

/** Tokens a run used, as recorded with it. */
export interface UsageEntry extends TokenCounts {
  at: number
  agent: string
  ticketId: string | null
  boardId: string
  costUsd: number
  source: RoutingSource | null
  models: ModelUsage[]
}

/** An activity entry without the ids it gets once every ticket's are put in order. */
type EntryOf<A> = A extends Activity ? Pick<A, 'type' | 'actor' | 'data'> : never
export type LogEntry = EntryOf<Activity> & { at: number }

/** A number from 0 to 1 that is always the same for the same text: what makes amounts uneven, but never random. */
export function jitter(seed: string) {
  let hash = 2166136261
  for (const char of seed) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619)
  hash = Math.imul(hash ^ (hash >>> 15), 2246822507)
  return ((hash ^ (hash >>> 13)) >>> 0) / 2 ** 32
}

/** The tokens behind a cost: mostly cache reads, as in real runs, in shares that differ a little from run to run. */
export function tokensFor(worker: Worker, costUsd: number, seed: string): TokenCounts {
  const weighted = (costUsd / WORKERS[worker].rate) * 1_000_000
  const reads = 0.38 + 0.16 * jitter(`${seed} reads`)
  const output = 0.2 + 0.08 * jitter(`${seed} output`)
  const input = 0.01 + 0.02 * jitter(`${seed} input`)
  return {
    inputTokens: Math.round(weighted * input),
    outputTokens: Math.round((weighted * output) / 5),
    cacheReadTokens: Math.round((weighted * reads) / 0.1),
    cacheWriteTokens: Math.round((weighted * (1 - reads - output - input)) / 1.25),
  }
}

/** A run's cost with the fractions of a cent that a real one has. It still rounds to what the story says. */
export const exactCost = (cents: number, seed: string) =>
  Math.round((cents + (jitter(`${seed} cost`) - 0.5) * 0.0098) * 1e6) / 1e6

export function usageEntry(
  worker: Worker,
  costUsd: number,
  seed: string,
  about: Pick<UsageEntry, 'at' | 'ticketId' | 'boardId' | 'source'>,
): UsageEntry {
  const counts = tokensFor(worker, costUsd, seed)
  const { name, billed } = WORKERS[worker]
  return { ...about, agent: name, ...counts, costUsd, models: [{ model: billed, ...counts, costUsd }] }
}

/** What asking Jev about a ticket used: its text is the input, and the output is free. */
function jevUsage(ticket: StoryTicket, at: number): UsageEntry {
  const inputTokens = 640 + Math.round((ticket.title.length + ticket.description.length) / 3.6)
  const counts = { inputTokens, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
  const costUsd = (inputTokens * JEV_INPUT_USD_PER_MILLION) / 1_000_000
  const models = [{ model: 'jev-1.14.0', ...counts, costUsd }]
  const about = { at, ticketId: ticket.id, boardId: ticket.board, source: null }
  return { ...about, agent: JEV_AGENT, ...counts, costUsd, models }
}

const call = (tool: string, summary: string, error = false): RunStep => ({ tool, summary, error })

const isTest = (file: string) => file.includes('.test.')

/** The tool calls of a run that has none written out: it reads the ticket's files, changes them and runs their tests. */
function stepsFor(ticket: StoryTicket, run: RunSpec, kind: 'plan' | 'work' | 'fix', number: number): RunStep[] {
  const { files, branch, title } = ticket
  const code = files.filter((file) => !isTest(file))
  const tests = files.filter(isTest)
  const folder = files[0].slice(0, files[0].lastIndexOf('/'))
  const start = [
    ...(kind === 'fix'
      ? [call('Bash', `gh pr view ${number} --comments`), call('Bash', `gh pr checks ${number}`)]
      : []),
    call('Grep', `export in ${folder}`),
    ...files.map((file) => call('Read', file)),
  ]
  if (kind === 'plan')
    return [...start, call('Glob', `${folder}/**/*.ts`), call('Bash', `git log --oneline -12 -- ${folder}`)]
  const end = [
    call('Bash', 'npm run typecheck'),
    call('Bash', 'npm run lint'),
    call('Bash', 'git diff --stat'),
    call('Bash', `git commit -am "${kind === 'fix' ? `Review: ${title}` : title}"`),
    call('Bash', `git push -u origin ${branch}`),
    ...(kind === 'fix' ? [] : [call('Bash', `gh pr create --base ${ticket.base ?? 'main'} --title "${title}"`)]),
  ]
  const middle: RunStep[] = []
  const wanted = Math.round(run.turns * 0.9) - start.length - end.length
  for (let i = 0; middle.length < wanted; i++) {
    const file = code[i % code.length]
    const test = tests[i % Math.max(tests.length, 1)]
    middle.push(call('Edit', file))
    if (i % 3 === 1) middle.push(call('Read', file))
    if (test) middle.push(call('Edit', test), call('Bash', `npx vitest run ${test}`, i === 0))
  }
  return [...start, ...middle.slice(0, Math.max(wanted, 0)), ...end]
}

/** What the story's log says about a ticket at a minute. */
export interface TicketState {
  ticket: StoryTicket
  worker: Worker
  source: RoutingSource | null
  column: string
  movedAt: number
  updatedAt: number
  description: string
  assignee: string | null
  estimate: TicketSize | null
  approval: 'pending' | 'approved' | null
  waitingSince: number | null
  pullRequest: PullRequest | null
  /** When its pull request got the checks or conflicts it has. */
  checkedAt: number
  jevPick: RoutingPick | null
  entries: LogEntry[]
  runs: (Omit<RunRecord, 'id' | 'createdAt'> & { at: number })[]
  live: (Pick<LiveRun, 'step' | 'tokens' | 'steps'> & { startedAt: number }) | null
  usage: UsageEntry[]
  attachments: (Omit<Attachment, 'createdAt'> & { at: number })[]
}

/** When each checklist step is done: spread over the run that ended with the pull request, or over the last one. */
function checkTimes(ticket: StoryTicket) {
  const opened = ticket.log.find((item) => item.do === 'open')?.at ?? Infinity
  const work = ticket.log.filter((item) => item.do === 'run').findLast((item) => item.at < opened)
  const items = parseChecklist(ticket.description)
  if (!work) return []
  return items.map(({ index, text }) => ({
    index,
    text,
    at: work.at + work.run.minutes * (0.3 + (0.62 * (index + 0.4 + 0.5 * jitter(text))) / items.length),
  }))
}

/**
 * Reads a ticket's log up to the minute `now`: null before it was created. `number` is its pull request's, which only
 * the order of all pull requests gives.
 */
export function replay(ticket: StoryTicket, now: number, number: number, repo: string): TicketState | null {
  if (ticket.createdAt > now) return null
  const { source, worker } = routeOf(ticket)
  const { name, model, effort } = WORKERS[worker]
  const author = ticket.createdBy ?? PERSON
  const state: TicketState = {
    ticket,
    worker,
    source,
    column: ticket.column,
    movedAt: ticket.createdAt,
    updatedAt: ticket.createdAt,
    description: ticket.description,
    assignee: null,
    estimate: null,
    approval: null,
    waitingSince: null,
    pullRequest: null,
    checkedAt: ticket.createdAt,
    jevPick: null,
    entries: [{ at: ticket.createdAt, type: 'created', actor: author, data: { column: ticket.column } }],
    runs: [],
    live: null,
    usage: [],
    attachments: [],
  }
  const add = (entry: LogEntry) => state.entries.push(entry)
  const move = (at: number, actor: string, to: string) => {
    if (state.column === to) return
    add({ at, type: 'moved', actor, data: { from: state.column, to } })
    state.column = to
    state.movedAt = at
  }
  const url = `https://github.com/${repo}/pull/${number}`
  const setPullRequest = (at: number, change: Partial<PullRequest>) => {
    if (state.pullRequest) state.pullRequest = { ...state.pullRequest, ...change }
    state.checkedAt = at
  }

  const log = ticket.log.filter((item) => item.at <= now).sort((a, b) => a.at - b.at)
  for (const item of log) {
    const { at } = item
    switch (item.do) {
      case 'move':
        move(at, PERSON, item.to)
        break
      case 'claim':
        state.assignee = name
        add({ at, type: 'claimed', actor: name, data: { assignee: name } })
        move(at, name, 'In Progress')
        if (source === 'jev' && model) state.jevPick = { model, effort, confidence: ticket.jev![1] }
        if (ticket.jev) state.usage.push(jevUsage(ticket, at))
        break
      case 'run': {
        const { run } = item
        const seed = `${ticket.id} ${state.runs.length}`
        const costUsd = exactCost(run.cost, seed)
        const kind = state.pullRequest
          ? 'fix'
          : state.estimate === null && run.turns < 20 && ticket.size === 'L'
            ? 'plan'
            : 'work'
        // Codex reports its runs through the API, without their turns or tool calls.
        const steps = worker === 'codex' ? [] : (run.steps ?? stepsFor(ticket, run, kind, number))
        const end = at + run.minutes
        const usage = usageEntry(worker, costUsd, seed, { at: end, ticketId: ticket.id, boardId: ticket.board, source })
        const tokens = totalTokens(usage)
        if (end > now) {
          // What a run has read so far it reads again at every turn, so its tokens grow faster towards the end.
          const progress = (now - at) / run.minutes
          const done = steps.slice(0, Math.max(1, Math.ceil(steps.length * progress)))
          const { tool, summary } = done[done.length - 1]
          const soFar = Math.round(tokens * progress ** 1.3)
          state.live = { startedAt: at, step: `${tool}: ${summary}`, tokens: soFar, steps: done }
          break
        }
        state.usage.push(usage)
        const {
          id: _id,
          createdAt: _createdAt,
          ...record
        } = runRecord({
          id: 0,
          ticketId: ticket.id,
          agent: name,
          outcome: run.outcome ?? 'finished',
          exitCode: run.outcome === 'failed' ? (run.exitCode ?? 1) : 0,
          durationMs: Math.round(run.minutes * 60_000 + jitter(`${seed} time`) * 900),
          turns: worker === 'codex' ? null : run.turns,
          tokens,
          costUsd,
          message: run.message ?? `Opened ${repo}#${number}: ${ticket.title}. Tests, typecheck and lint pass.`,
          steps,
        })
        state.runs.push({ ...record, at: end })
        break
      }
      case 'plan':
        state.estimate = ticket.size ?? 'S'
        state.approval = item.held ? 'pending' : null
        add({
          at,
          type: 'plan',
          actor: name,
          data: { body: item.body, estimate: state.estimate, held: item.held ?? false },
        })
        break
      case 'approve':
        state.approval = 'approved'
        add({ at, type: 'approved', actor: PERSON, data: { estimate: state.estimate } })
        break
      case 'comment':
        add({ at, type: 'comment', actor: item.by ?? name, data: { body: item.body } })
        break
      case 'attach': {
        const id = `${ticket.id}-${item.filename.replace(/\W/g, '-')}`
        const about = { filename: item.filename, contentType: 'image/png' } as const
        add({ at, type: 'attachment', actor: name, data: { attachmentId: id, ...about } })
        state.attachments.push({ id, ticketId: ticket.id, ...about, size: item.size, actor: name, at, url: item.url })
        break
      }
      case 'open':
        state.pullRequest = pullRequest({ repo, number, url, title: ticket.title, checks: 'pending' })
        state.checkedAt = at
        add({ at, type: 'pull_request', actor: name, data: { url, event: 'linked' } })
        move(at, name, 'Review')
        break
      case 'checks':
        setPullRequest(at, {
          checks: item.status,
          failingChecks: (item.failing ?? []).map((check) => ({ ...check, url: `${url}/checks` })),
        })
        break
      case 'conflict':
        setPullRequest(at, { conflicts: item.found })
        break
      case 'merge':
        setPullRequest(at, { state: 'merged', checks: 'passing', failingChecks: [], conflicts: false })
        add({ at, type: 'pull_request', actor: item.by ?? PERSON, data: { url, event: 'merged' } })
        move(at, item.by ?? PERSON, 'Done')
        break
      case 'giveUp':
        setPullRequest(at, { state: 'closed' })
        if (state.pullRequest) add({ at, type: 'pull_request', actor: 'github', data: { url, event: 'closed' } })
        move(at, PERSON, 'Cancelled')
        break
    }
  }

  for (const { index, text, at } of checkTimes(ticket)) {
    if (at > now) continue
    add({ at, type: 'checked', actor: name, data: { item: text, checked: true } })
    state.description = setChecklistItem(state.description, index, true) ?? state.description
  }
  state.entries.sort((a, b) => a.at - b.at)
  state.updatedAt = state.entries.at(-1)?.at ?? ticket.createdAt

  // The agent waits for a person when its comment is the last one, or its plan needs approval (as the server has it).
  const said = state.entries.findLast((entry) => entry.type === 'comment' || entry.type === 'plan')
  const waits = state.assignee !== null && said?.actor === state.assignee
  if (waits && (said.type === 'comment' || state.approval === 'pending') && state.column === 'In Progress') {
    state.waitingSince = said.at
  }
  return state
}

export const openedAt = (ticket: StoryTicket) => ticket.log.find((item) => item.do === 'open')?.at ?? null
