import {
  type Activity,
  type AgentRun,
  type BoardDetail,
  type BoardSummary,
  type Column,
  type JevSuggestion,
  type MergePlan,
  type OverviewActivity,
  type Plan,
  type PlanDetail,
  type RunRecord,
  type Ticket,
  totalTokens,
} from '@shared/domain'
import { ago, boardDetail } from '../mock/builders.ts'
import { createWorld, type DemoWorld } from '../mock/world.ts'
import { historyTickets, OTHER_TICKETS, type DayClock } from './history.ts'
import { API_BOARD, BOARD, NUMBERS, PLAN, TICKETS, WEBSITE_BOARD } from './ids.ts'
import { jitter, type LogEntry, openedAt, replay, type StoryTicket, type TicketState, WORKERS } from './log.ts'
import { storyOverview, storyUsage, storyRouting, storySuggestion } from './overview.ts'
import { planAt, planUsage } from './plan.ts'
import { storyAgentServices, storySetup } from './setup.ts'
import { AUTO_MERGE_AT, LUMEN_TICKETS } from './tickets.ts'

/** The five moments of the story, in minutes of its clock. */
export const MOMENTS = {
  /** The board before the plan: a handful of tickets that have nothing to do with it. */
  empty: 0,
  /** A minute after Maya approved the plan: its nine tickets in Todo, with their epics and blockers. */
  planned: 32.2,
  /** Three agents running, the sync engine waiting for its plan to be approved, the app shell's checks failing. */
  working: 70.2,
  /** Four pull requests in review (passing, pending, a conflict and a stacked pair), auto-merge on. */
  review: 101.2,
  /** The plan's tickets merged, with runs and costs on all of them. */
  shipped: 137.4,
} as const
export type Moment = keyof typeof MOMENTS

const COLUMNS = [
  { name: 'Backlog', color: 'gray' },
  { name: 'Todo', color: 'blue' },
  { name: 'In Progress', color: 'amber' },
  { name: 'Review', color: 'violet' },
  { name: 'Done', color: 'green' },
  { name: 'Cancelled', color: 'gray' },
] as const satisfies readonly Pick<Column, 'name' | 'color'>[]

/** A column's id, the same at every moment: `lumen-in-progress`. */
export const columnId = (board: string, name: string) => `${board}-${name.toLowerCase().replace(/\s+/g, '-')}`

interface BoardSpec {
  id: string
  name: string
  description: string
  repo: string
  /** The first pull request number of the story's two weeks. */
  firstPullRequest: number
  summary: (now: number) => Partial<BoardSummary>
  tags: string[]
  epics: { title: string; description: string; color: Column['color'] }[]
}

const BOARDS: BoardSpec[] = [
  {
    id: BOARD,
    name: 'Lumen',
    description: 'The notes app: web and desktop. Pull requests need a green `e2e (chromium)`.',
    repo: 'acme/lumen',
    firstPullRequest: 412,
    summary: (now) => ({
      agentModel: 'opus',
      agentEffort: 'high',
      agentConcurrency: 3,
      approvalSize: 'L',
      archiveDoneDays: 3,
      autoMerge: now >= AUTO_MERGE_AT,
      deleteMergedBranches: true,
      jevEnabled: true,
      jevMode: 'on',
      jevThreshold: 0.7,
      jevModels: ['opus', 'sonnet', 'haiku'],
    }),
    tags: ['feature', 'bug', 'editor', 'sync', 'copy', 'performance'],
    epics: [
      {
        title: 'Offline mode',
        description: 'Read and edit notes without a connection, and sync them later.',
        color: 'teal',
      },
      { title: 'Onboarding', description: 'The first ten minutes with Lumen.', color: 'orange' },
      { title: 'Billing', description: 'Plans, invoices and payments.', color: 'pink' },
    ],
  },
  {
    id: API_BOARD,
    name: 'Lumen API',
    description: 'The sync and billing API. Codex works some tickets here through the board’s API.',
    repo: 'acme/lumen-api',
    firstPullRequest: 287,
    summary: () => ({ agentModel: 'sonnet', agentEffort: 'medium', agentConcurrency: 2, autoMerge: true }),
    tags: ['feature', 'bug'],
    epics: [],
  },
  {
    id: WEBSITE_BOARD,
    name: 'Website',
    description: 'lumen’s marketing site and blog.',
    repo: 'acme/lumen-website',
    firstPullRequest: 96,
    summary: () => ({ agentModel: 'sonnet', agentEffort: 'medium', agentConcurrency: 1 }),
    tags: ['feature', 'bug', 'copy', 'performance'],
    epics: [],
  },
]

const MINUTE = 60_000
/** As `server/store/auto-merge.ts` says it. */
const NO_AUTO_MERGE = 'Marked to merge by hand'

/** Where a ticket of a column goes: the backlog and Todo by number, the others with the one that came last on top. */
const boardOrder = (a: TicketState, b: TicketState) =>
  a.column === 'Backlog' || a.column === 'Todo' ? a.ticket.number - b.ticket.number : b.movedAt - a.movedAt

/** The story's world at a minute of its clock. Every moment is one of these. */
export function storyWorldAt(now: number): DemoWorld {
  const clock = Date.parse(ago({}))
  const iso = (at: number) => new Date(clock - (now - at) * MINUTE).toISOString()
  const today = new Date(clock)
  today.setHours(0, 0, 0, 0)
  const day: DayClock = (n, hour) => {
    const date = new Date(today)
    let left = n
    do {
      date.setDate(date.getDate() - 1)
      const weekday = date.getDay()
      if (n === 0 ? weekday === 6 : weekday !== 0 && weekday !== 6) left--
    } while (left > 0 || (n === 0 && date.getDay() !== 6))
    date.setTime(date.getTime() + hour * 60 * MINUTE)
    return now - (clock - date.getTime()) / MINUTE
  }

  const all: StoryTicket[] = [...historyTickets(day), ...LUMEN_TICKETS, ...OTHER_TICKETS]
  const states: TicketState[] = []
  for (const spec of BOARDS) {
    const tickets = all.filter((ticket) => ticket.board === spec.id)
    // Pull requests are numbered in the order they were opened, with the numbers of issues and others in between.
    const opened = tickets.filter((ticket) => openedAt(ticket) !== null).sort((a, b) => openedAt(a)! - openedAt(b)!)
    for (const ticket of tickets) {
      const index = opened.indexOf(ticket)
      const number = spec.firstPullRequest + index + Math.floor(index / 3) + (index > 20 ? 2 : 0)
      const state = replay(ticket, now, number, spec.repo)
      if (state) states.push(state)
    }
  }

  // Activity ids count up in the order it happened, over all tickets.
  const numbered = states
    .flatMap((state) => state.entries.map((entry) => ({ state, entry })))
    .sort((a, b) => a.entry.at - b.entry.at || a.state.ticket.number - b.state.ticket.number)
  const activity = new Map<string, Activity[]>()
  const feed: OverviewActivity[] = []
  numbered.forEach(({ state, entry }, index) => {
    const { at, ...rest } = entry satisfies LogEntry
    const item: Activity = { ...rest, id: 8_000 + index, ticketId: state.ticket.id, createdAt: iso(at) }
    activity.set(state.ticket.id, [...(activity.get(state.ticket.id) ?? []), item])
    feed.push({
      ...item,
      ticket: {
        number: state.ticket.number,
        title: state.ticket.title,
        boardId: state.ticket.board,
        boardName: BOARDS.find((b) => b.id === state.ticket.board)!.name,
      },
    })
  })

  const ticketOf = (
    state: TicketState,
    columnIds: Map<string, string>,
    tagIds: Map<string, string>,
    epicIds: Map<string, string>,
    archiveDays: number | null,
  ): Ticket => {
    const { ticket } = state
    const runs = state.usage.filter((usage) => usage.agent !== 'jev')
    const cost = state.usage.reduce((sum, usage) => sum + usage.costUsd, 0)
    const entries = activity.get(ticket.id) ?? []
    const { model, effort } = WORKERS[state.worker]
    const run: AgentRun | null = state.live && {
      startedAt: iso(state.live.startedAt),
      seenAt: iso(now - 0.3),
      step: state.live.step,
      tokens: state.live.tokens,
      stopRequested: null,
    }
    return {
      id: ticket.id,
      boardId: ticket.board,
      number: ticket.number,
      columnId: columnIds.get(state.column)!,
      title: ticket.title,
      description: state.description,
      priority: ticket.priority ?? 'none',
      assignee: state.assignee,
      dueDate: ticket.due === undefined ? null : dueDate(clock, ticket.due),
      agentEffort: ticket.own ? effort : null,
      agentModel: ticket.own ? model : null,
      agentDocker: null,
      noAutoMerge: ticket.noAutoMerge ?? false,
      agentUltracode: false,
      repeat: null,
      tagIds: (ticket.tags ?? []).map((name) => tagIds.get(name)!),
      pullRequest: state.pullRequest && { ...state.pullRequest, checkedAt: iso(Math.max(state.checkedAt, now - 1.1)) },
      position: 0,
      version: entries.length + 1,
      commentCount: entries.filter((entry) => entry.type === 'comment').length,
      attachmentCount: state.attachments.length,
      usage: {
        runs: runs.length,
        tokens: state.usage.reduce((sum, usage) => sum + totalTokens(usage), 0),
        costUsd: state.usage.length ? Math.round(cost * 1e6) / 1e6 : null,
      },
      run,
      waitingSince: state.waitingSince === null ? null : iso(state.waitingSince),
      estimate: state.estimate,
      approval: state.approval,
      jevPick: state.jevPick,
      movedAt: iso(state.movedAt),
      archived: archiveDays !== null && state.column === 'Done' && now - state.movedAt > archiveDays * 1440,
      autoMergeWait: null,
      parentId: ticket.parent ?? null,
      subtickets: null,
      epicId: ticket.epic ? epicIds.get(ticket.epic)! : null,
      createdAt: iso(ticket.createdAt),
      updatedAt: iso(state.updatedAt),
    }
  }

  const details: BoardDetail[] = BOARDS.map((spec) => {
    const summary = spec.summary(now)
    const columns = COLUMNS.map((column) => ({ ...column, id: columnId(spec.id, column.name) }))
    const columnIds = new Map(columns.map((column) => [column.name, column.id]))
    const tagIds = new Map(spec.tags.map((name) => [name, `${spec.id}-tag-${name}`]))
    const epicIds = new Map(
      spec.epics.map((epic) => [epic.title, `${spec.id}-epic-${epic.title.toLowerCase().replace(/\s+/g, '-')}`]),
    )
    const own = states
      .filter((state) => state.ticket.board === spec.id)
      .sort(
        (a, b) =>
          COLUMNS.findIndex((c) => c.name === a.column) - COLUMNS.findIndex((c) => c.name === b.column) ||
          boardOrder(a, b),
      )
    const tickets = own.map((state) => ticketOf(state, columnIds, tagIds, epicIds, summary.archiveDoneDays ?? null))
    const detail = boardDetail({
      board: {
        id: spec.id,
        name: spec.name,
        description: spec.description,
        githubRepo: spec.repo,
        createdAt: iso(-62 * 1440),
        updatedAt: iso(Math.min(now, AUTO_MERGE_AT > now ? -1440 : AUTO_MERGE_AT)),
        ...summary,
      },
      columns,
      tags: spec.tags.map((name) => ({ id: tagIds.get(name), name })),
      epics: spec.epics.map((epic) => ({
        ...epic,
        id: epicIds.get(epic.title),
        createdAt: iso(-40 * 1440),
        updatedAt: iso(now - 5),
      })),
      tickets,
    })
    return {
      ...detail,
      tickets: detail.tickets.map((ticket) => ({ ...ticket, autoMergeWait: autoMergeWait(ticket, detail, now, iso) })),
    }
  })

  const usage = [...states.flatMap((state) => state.usage), ...planUsage(now)]
  const lumen = details[0]
  const planTickets = lumen.tickets.filter((ticket) => ticket.description.includes(`/plans/${PLAN}`))
  const plan = planAt(now, iso, planTickets.filter((ticket) => ticket.columnId === columnId(BOARD, 'Done')).length)
  const runsOf = (state: TicketState): RunRecord[] =>
    state.runs
      .map(({ at, ...record }, index) => ({
        ...record,
        id: Math.round(3_000 + jitter(state.ticket.id) * 40_000) * 10 + index,
        createdAt: iso(at),
      }))
      .reverse()

  return createWorld(details, {
    activity: Object.fromEntries(activity),
    runs: Object.fromEntries(states.map((state) => [state.ticket.id, runsOf(state)])),
    liveRuns: Object.fromEntries(
      states.flatMap((state) => {
        const ticket = details.flatMap((detail) => detail.tickets).find((other) => other.id === state.ticket.id)!
        return state.live && ticket.run
          ? [[state.ticket.id, { ...ticket.run, steps: state.live.steps, omittedSteps: null }]]
          : []
      }),
    ),
    attachments: Object.fromEntries(
      states.map((state) => [
        state.ticket.id,
        state.attachments.map(({ at, ...attachment }) => ({ ...attachment, createdAt: iso(at) })),
      ]),
    ),
    plans: plan ? { [BOARD]: [listed(plan)] } : {},
    planDetails: plan ? { [PLAN]: plan } : {},
    mergePlans: { [BOARD]: mergePlan(lumen) },
    jevSuggestions: { [BOARD]: jevSuggestion },
    agentSuggestions: Object.fromEntries(
      details.map((detail) => [detail.board.id, storySuggestion(detail.board.id, states, details)]),
    ),
    overviews: Object.fromEntries(
      ([7, 14, 30] as const).map((days) => [
        days,
        storyOverview({ days, now, iso, states, details, activity, usage, feed }),
      ]),
    ),
    overviewActivity: feed.toReversed(),
    claudeUsage: storyUsage(iso, now),
    setup: storySetup('ready', iso(now)),
    agentServices: storyAgentServices(details, iso(now)),
  })
}

/** A plan as the board's list of them has it: without what only its own page shows. */
function listed(detail: PlanDetail): Plan {
  const { revisions: _revisions, comments: _comments, feedback: _feedback, tickets: _tickets, ...plan } = detail
  return plan
}

/** The story's world at one of its moments. */
export const storyWorld = (moment: Moment): DemoWorld => storyWorldAt(MOMENTS[moment])

const dueDate = (clock: number, days: number) => {
  const date = new Date(clock + days * 1440 * MINUTE)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** Why auto-merge hasn't merged a pull request in review, in its words (see `server/merge-queue.ts`). */
function autoMergeWait(
  ticket: Ticket,
  detail: BoardDetail,
  now: number,
  iso: (at: number) => string,
): Ticket['autoMergeWait'] {
  const pullRequest = ticket.pullRequest
  if (!detail.board.autoMerge || ticket.columnId !== detail.board.reviewColumnId || pullRequest?.state !== 'open')
    return null
  const since = iso(Math.max(AUTO_MERGE_AT, now - 2.4))
  if (ticket.noAutoMerge) return { reason: NO_AUTO_MERGE, failed: false, since }
  if (pullRequest.conflicts) return { reason: 'Merge conflicts', failed: false, since }
  if (pullRequest.checks === 'pending') return { reason: 'Waiting for checks', failed: false, since }
  if (pullRequest.checks === 'failing')
    return {
      reason: `Checks failing: ${pullRequest.failingChecks.map((check) => check.name).join(', ')}`,
      failed: false,
      since,
    }
  const base = ticket.id === TICKETS.syncEngine && detail.tickets.find((other) => other.id === TICKETS.conflicts)
  if (base && base.pullRequest?.state === 'open')
    return { reason: `Waits for #${NUMBERS.conflicts} to merge first`, failed: false, since }
  return null
}

/** The order the merge queue would merge the board's reviewed pull requests in. */
function mergePlan(detail: BoardDetail): MergePlan {
  const reviewed = detail.tickets.filter(
    (ticket) => ticket.columnId === detail.board.reviewColumnId && ticket.pullRequest?.state === 'open',
  )
  const items = reviewed.map((ticket) => {
    const pullRequest = ticket.pullRequest!
    const spec = LUMEN_TICKETS.find((other) => other.id === ticket.id)
    const stackedOn =
      spec?.base && reviewed.find((other) => LUMEN_TICKETS.find((s) => s.id === other.id)?.branch === spec.base)
    return {
      ticketId: ticket.id,
      ticketNumber: ticket.number,
      ticketTitle: ticket.title,
      url: pullRequest.url,
      repo: pullRequest.repo,
      number: pullRequest.number,
      title: pullRequest.title,
      base: spec?.base ?? 'main',
      head: spec?.branch ?? null,
      headSha: Math.floor(jitter(`${ticket.id} head`) * 2 ** 32)
        .toString(16)
        .padStart(8, '0')
        .repeat(5),
      after: stackedOn ? [stackedOn.id] : [],
      overlaps: [],
      warning: null,
      skip: pullRequest.conflicts ? `Has conflicts with main` : null,
    }
  })
  return { items: items.sort((a, b) => a.after.length - b.after.length), methods: ['squash', 'merge', 'rebase'] }
}

/** Jev's answer when a scene asks it about the edit queue (`POST /boards/:id/jev-suggestion`). */
export const jevSuggestion: JevSuggestion = {
  model: 'opus',
  effort: 'high',
  confidence: 0.81,
  probabilities: {
    model: { opus: 0.81, sonnet: 0.16, haiku: 0.02, fable: 0.01 },
    effort: { high: 0.86, medium: 0.09, xhigh: 0.04, low: 0.01, max: 0 },
    fullySpecified: 0.92,
  },
}

export { storyRouting }
