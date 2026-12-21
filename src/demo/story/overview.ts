import {
  type Activity,
  addUsage,
  AGENT_DEFAULTS,
  AGENT_EFFORTS,
  agentWorkerName,
  type AgentSettingStats,
  type AgentSuggestion,
  type BoardDetail,
  type ClaudeUsage,
  JEV_AGENT,
  noUsage,
  type Overview,
  type OverviewActivity,
  type OverviewAgent,
  type OverviewCompletion,
  type OverviewEventKind,
  type OverviewRange,
  type OverviewTicket,
  type OverviewUsage,
  parseWorkerName,
  ROUTING_MIN_FINISHED,
  ROUTING_MIN_SETTING_TICKETS,
  type RoutedSource,
  type RoutingComparison,
  type SettingReport,
  totalTokens,
  type UsageTotals,
  type WorkSession,
  type WorkState,
  weightedTokens,
  workerSetting,
} from '@shared/domain'
import { claudeUsage } from '../mock/builders.ts'
import { jitter, JEV_THRESHOLD, type TicketState, type UsageEntry, WORKERS } from './log.ts'

/*
 * The overview, worked out from the story's log the way `server/store/overview.ts` and `server/store/routing.ts` work
 * it out from the database, so its numbers are the boards' numbers.
 */

const DAY = 1440

interface Input {
  days: OverviewRange
  now: number
  iso: (at: number) => string
  states: TicketState[]
  details: BoardDetail[]
  activity: Map<string, Activity[]>
  usage: UsageEntry[]
  feed: OverviewActivity[]
}

const key = (name: string) => name.toLowerCase()
const sum = (values: Iterable<number>) => [...values].reduce((total, value) => total + value, 0)
const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places

/** A board's tickets that are finished or given up on, and whether they were finished. */
function decided(states: TicketState[], boardId: string) {
  return new Map(
    states
      .filter((state) => state.ticket.board === boardId)
      .flatMap((state) => {
        const finished = state.column === 'Done' || state.pullRequest?.state === 'merged'
        const givenUp = state.column === 'Cancelled' || state.pullRequest?.state === 'closed'
        return finished || givenUp ? [[state.ticket.id, finished] as const] : []
      }),
  )
}

type Setting = { model: string; effort: string }
const sameSetting = (a: Setting, b: Setting) => a.model === b.model && a.effort === b.effort
const settingKey = (setting: Setting) => `${setting.model}/${setting.effort}`

/** The decided tickets of a board with the setting that did most of their work (as `workedTickets` on the server). */
function workedTickets(states: TicketState[], boardId: string, agent?: string) {
  const finished = decided(states, boardId)
  return states.flatMap((state) => {
    if (!finished.has(state.ticket.id)) return []
    const byAgent = new Map<string, number>()
    for (const run of state.usage) {
      if (run.agent !== JEV_AGENT) byAgent.set(run.agent, (byAgent.get(run.agent) ?? 0) + weightedTokens(run))
    }
    const main = [...byAgent]
      .filter(([name]) => parseWorkerName(name)?.effort)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]
    const setting = main && (agent === undefined || parseWorkerName(main[0])?.agent === agent) && workerSetting(main[0])
    if (!setting) return []
    const runs = state.usage.filter((run) => run.agent !== JEV_AGENT)
    return [
      {
        state,
        setting,
        finished: finished.get(state.ticket.id)!,
        costUsd: round(sum(runs.map((run) => run.costUsd)), 6),
        weightedTokens: sum(runs.map(weightedTokens)),
        tokens: sum(runs.map(totalTokens)),
      },
    ]
  })
}

type Worked = ReturnType<typeof workedTickets>[number] & { similarity: number }

function statsFor(tickets: Worked[]): AgentSettingStats {
  const average = (value: (ticket: Worked) => number) =>
    sum(tickets.map((ticket) => value(ticket) * ticket.similarity)) / sum(tickets.map((ticket) => ticket.similarity))
  const successRate = average((ticket) => (ticket.finished ? 1 : 0))
  const costUsd = average((ticket) => ticket.costUsd)
  const weighted = average((ticket) => ticket.weightedTokens)
  return {
    ...tickets[0].setting,
    tickets: tickets.length,
    finished: tickets.filter((ticket) => ticket.finished).length,
    successRate: round(successRate, 3),
    costUsd: round(costUsd, 6),
    costPerFinishedUsd: successRate ? round(costUsd / successRate, 6) : null,
    tokens: Math.round(average((ticket) => ticket.tokens)),
    weightedTokens: Math.round(weighted),
    weightedTokensPerFinished: successRate ? Math.round(weighted / successRate) : null,
    similar: tickets.slice(0, 5).map(({ state, finished, costUsd, tokens, similarity }) => ({
      id: state.ticket.id,
      number: state.ticket.number,
      title: state.ticket.title,
      similarity,
      finished,
      costUsd,
      tokens,
    })),
  }
}

const bySetting = (tickets: Worked[]) => {
  const groups = new Map<string, Worked[]>()
  for (const ticket of tickets)
    groups.set(settingKey(ticket.setting), [...(groups.get(settingKey(ticket.setting)) ?? []), ticket])
  return [...groups.values()]
}

/** How the boards' decided tickets went at each model and effort, the most tickets first. */
export function settingReport(states: TicketState[], boardIds: string[]): SettingReport[] {
  const worked = boardIds.flatMap((id) => workedTickets(states, id).map((ticket) => ({ ...ticket, similarity: 1 })))
  return bySetting(worked)
    .map((tickets) => {
      const { similar: _, ...stats } = statsFor(tickets)
      return stats
    })
    .sort(
      (a, b) =>
        b.tickets - a.tickets ||
        a.model.localeCompare(b.model) ||
        AGENT_EFFORTS.indexOf(a.effort) - AGENT_EFFORTS.indexOf(b.effort),
    )
}

const ROUTED: readonly RoutedSource[] = ['jev', 'history', 'default']

/** Cost per finished ticket of each routing source, as `compareRouting` on the server works it out. */
export function storyRouting(states: TicketState[], details: BoardDetail[]): RoutingComparison {
  const none = () => ({ tickets: 0, picked: 0, worked: 0, unmeasured: 0, finished: 0, costUsd: 0, weightedTokens: 0 })
  const totals: Record<RoutedSource, ReturnType<typeof none>> = { jev: none(), history: none(), default: none() }
  const jev = { calls: 0, costUsd: 0 }
  for (const { board } of details) {
    for (const state of states.filter((other) => other.ticket.board === board.id)) {
      for (const run of state.usage.filter((usage) => usage.agent === JEV_AGENT)) {
        jev.calls++
        jev.costUsd += run.costUsd
      }
    }
    const worked = workedTickets(states, board.id, board.agentName ?? AGENT_DEFAULTS.name)
    const settings = new Map<string, { tickets: number; finished: number; costUsd: number; weightedTokens: number }>()
    for (const ticket of worked) {
      const stats = settings.get(settingKey(ticket.setting)) ?? {
        tickets: 0,
        finished: 0,
        costUsd: 0,
        weightedTokens: 0,
      }
      settings.set(settingKey(ticket.setting), {
        tickets: stats.tickets + 1,
        finished: stats.finished + (ticket.finished ? 1 : 0),
        costUsd: stats.costUsd + ticket.costUsd,
        weightedTokens: stats.weightedTokens + ticket.weightedTokens,
      })
    }
    const fallback = {
      model: board.agentModel ?? AGENT_DEFAULTS.model,
      effort: board.agentEffort ?? AGENT_DEFAULTS.effort,
    }
    for (const actual of worked) {
      const { ticket } = actual.state
      const outcomeAt = (pick: Setting) => {
        if (sameSetting(pick, actual.setting))
          return { finished: actual.finished ? 1 : 0, costUsd: actual.costUsd, weightedTokens: actual.weightedTokens }
        const stats = settings.get(settingKey(pick))
        if (!stats || stats.tickets < ROUTING_MIN_SETTING_TICKETS) return null
        return {
          finished: stats.finished / stats.tickets,
          costUsd: stats.costUsd / stats.tickets,
          weightedTokens: stats.weightedTokens / stats.tickets,
        }
      }
      const setting = (worker: keyof typeof WORKERS | undefined): Setting | null => {
        const found = worker && WORKERS[worker]
        return found && found.model && found.effort ? { model: found.model, effort: found.effort } : null
      }
      const history = setting(ticket.history)
      const jevAbove = ticket.jev && ticket.jev[1] >= JEV_THRESHOLD ? setting(ticket.jev[0]) : null
      const picks: Record<RoutedSource, [Setting | null, Setting]> = {
        jev: [jevAbove, jevAbove ?? history ?? fallback],
        history: [history, history ?? fallback],
        default: [fallback, fallback],
      }
      for (const source of ROUTED) {
        const [own, pick] = picks[source]
        const total = totals[source]
        if (own) total.picked++
        const outcome = outcomeAt(pick)
        if (!outcome) {
          total.unmeasured++
          continue
        }
        total.tickets++
        if (sameSetting(pick, actual.setting)) total.worked++
        total.finished += outcome.finished
        total.costUsd += outcome.costUsd
        total.weightedTokens += outcome.weightedTokens
      }
    }
  }
  const sources = ROUTED.filter((source) => source === 'default' || totals[source].picked > 0)
    .map((source) => {
      const total = totals[source]
      return {
        source,
        ...total,
        finished: round(total.finished, 2),
        successRate: total.tickets ? round(total.finished / total.tickets, 3) : null,
        costUsd: round(total.costUsd, 6),
        weightedTokens: Math.round(total.weightedTokens),
        costPerFinished: total.finished ? round(total.costUsd / total.finished, 6) : null,
      }
    })
    .sort((a, b) => (a.costPerFinished ?? Infinity) - (b.costPerFinished ?? Infinity))
  const settled =
    sources.length > 1 &&
    sources.every((source) => source.costPerFinished !== null && source.finished >= ROUTING_MIN_FINISHED)
  return {
    unit: 'usd',
    sources,
    verdict: settled ? sources[0].source : null,
    jev: { calls: jev.calls, costUsd: round(jev.costUsd, 6) },
  }
}

/** What the board's similar tickets suggest for a new one: the answer of `GET /boards/:id/agent-suggestion`. */
export function storySuggestion(boardId: string, states: TicketState[], details: BoardDetail[]): AgentSuggestion {
  const board = details.find((detail) => detail.board.id === boardId)!.board
  const worked = workedTickets(states, boardId, board.agentName ?? AGENT_DEFAULTS.name)
    .map((ticket) => ({ ...ticket, similarity: round(0.22 + 0.6 * jitter(`${ticket.state.ticket.id} similar`), 3) }))
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, 20)
  const options = bySetting(worked).map(statsFor)
  const sampled = options.filter((option) => option.tickets >= 2)
  const best = Math.max(0, ...sampled.map((option) => option.successRate))
  const perFinished = (option: AgentSettingStats) => option.costPerFinishedUsd ?? Infinity
  const suggestion =
    sampled.filter((option) => option.successRate >= best - 0.2).sort((a, b) => perFinished(a) - perFinished(b))[0] ??
    null
  options.sort(
    (a, b) =>
      Number(b === suggestion) - Number(a === suggestion) ||
      b.successRate - a.successRate ||
      perFinished(a) - perFinished(b),
  )
  return {
    suggestion,
    options,
    routing: storyRouting(
      states,
      details.filter((detail) => detail.board.id === boardId),
    ),
  }
}

/** The overview of the last `days` days, as `getOverview` on the server makes it. */
export function storyOverview({ days, now, iso, states, details, activity, usage: allUsage, feed }: Input): Overview {
  const since = iso(now - days * DAY)
  const generatedAt = iso(now)
  const tickets = details.flatMap((detail) => detail.tickets)
  const columnNames = new Map(details.flatMap((detail) => detail.columns.map((column) => [column.id, column.name])))
  const workflow = { review: 'review', done: 'done' }
  const ticketCosts = new Map<string, number>()
  for (const run of allUsage)
    if (run.ticketId) ticketCosts.set(run.ticketId, (ticketCosts.get(run.ticketId) ?? 0) + run.costUsd)

  const sessions: WorkSession[] = []
  const completions: OverviewCompletion[] = []
  const completedBy = new Map<string, number>()
  const completedOn = new Map<string, number>()
  const stateSince = new Map<string, string>()
  const increment = (counts: Map<string, number>, name: string) => counts.set(name, (counts.get(name) ?? 0) + 1)
  for (const ticket of tickets) {
    const all = activity.get(ticket.id) ?? []
    if (!ticket.assignee && !all.some((entry) => entry.createdAt >= since)) continue
    const entries = all.filter((entry) =>
      ['created', 'moved', 'claimed', 'released', 'pull_request'].includes(entry.type),
    )
    let assignee: string | null = null
    let column: string | null = null
    let closed = false
    let state: WorkState | null = null
    let session: WorkSession | null = null
    let startedAt: string | null = null
    let reviewSince: string | null = null
    for (const entry of entries) {
      if (entry.type === 'created') column = key(entry.data.column)
      if (entry.type === 'moved') {
        column = key(entry.data.to)
        if (column === workflow.done && entry.createdAt >= since) {
          increment(completedOn, ticket.boardId)
          if (assignee) increment(completedBy, assignee)
          const at = Date.parse(entry.createdAt)
          completions.push({
            ticketId: ticket.id,
            boardId: ticket.boardId,
            at: entry.createdAt,
            cycleMs: startedAt ? at - Date.parse(startedAt) : null,
            reviewMs: reviewSince ? at - Date.parse(reviewSince) : null,
            costUsd: ticketCosts.get(ticket.id) ?? null,
          })
        }
        if (column === workflow.done) startedAt = null
        reviewSince = column === workflow.review ? (reviewSince ?? entry.createdAt) : null
      }
      if (entry.type === 'claimed') assignee = entry.data.assignee
      if (entry.type === 'released') assignee = null
      if (entry.type === 'pull_request') closed = entry.data.event === 'closed'
      const previous: WorkState | null = state
      const shut = closed || column === workflow.done || column === 'cancelled'
      state = !assignee || column === null || shut ? null : column === workflow.review ? 'review' : 'working'
      const worker = state === 'working' ? assignee : null
      if (session && session.agent !== worker) {
        session.end = entry.createdAt
        session = null
      }
      if (worker && !session) {
        session = { agent: worker, ticketId: ticket.id, boardId: ticket.boardId, start: entry.createdAt, end: null }
        sessions.push(session)
        startedAt ??= entry.createdAt
      }
      if (entry.type !== 'pull_request' || state !== previous) stateSince.set(ticket.id, entry.createdAt)
    }
  }
  const clipped = sessions
    .filter((session) => (session.end ?? generatedAt) > since)
    .map((session) => ({ ...session, start: session.start < since ? since : session.start }))
  const workedMs = new Map<string, number>()
  for (const session of clipped) {
    const duration = Date.parse(session.end ?? generatedAt) - Date.parse(session.start)
    workedMs.set(session.agent, (workedMs.get(session.agent) ?? 0) + duration)
  }

  const usage: OverviewUsage[] = allUsage
    .filter((run) => iso(run.at) >= since)
    .sort((a, b) => a.at - b.at)
    .map(({ at, source, ...run }) => ({ ...run, at: iso(at), apiKey: false, routingSource: source }))
  const usageBy = new Map<string, UsageTotals>()
  const tokensOn = new Map<string, number>()
  const costOn = new Map<string, number>()
  for (const run of usage) {
    if (run.agent !== JEV_AGENT) usageBy.set(run.agent, addUsage(usageBy.get(run.agent) ?? noUsage(), run))
    tokensOn.set(run.boardId, (tokensOn.get(run.boardId) ?? 0) + totalTokens(run))
    costOn.set(run.boardId, (costOn.get(run.boardId) ?? 0) + (run.costUsd ?? 0))
  }

  const workedInRange = new Set(usage.flatMap((run) => (run.ticketId ? [run.ticketId] : [])))
  const ticketUsage = states
    .filter((state) => workedInRange.has(state.ticket.id))
    .map((state) => {
      const ticket = tickets.find((other) => other.id === state.ticket.id)!
      const detail = details.find((other) => other.board.id === ticket.boardId)!
      return {
        id: ticket.id,
        boardId: ticket.boardId,
        boardName: detail.board.name,
        number: ticket.number,
        title: ticket.title,
        column: columnNames.get(ticket.columnId)!,
        tags: detail.tags.filter((tag) => ticket.tagIds.includes(tag.id)).sort((a, b) => a.name.localeCompare(b.name)),
        usage: ticket.usage,
      }
    })
    .sort((a, b) => b.usage.tokens - a.usage.tokens || a.number - b.number)

  const holdings = new Map<string, OverviewTicket[]>()
  const boardCounts = new Map<string, { open: number; working: number; review: number }>()
  for (const ticket of tickets) {
    const detail = details.find((other) => other.board.id === ticket.boardId)!
    const counts = boardCounts.get(ticket.boardId) ?? { open: 0, working: 0, review: 0 }
    boardCounts.set(ticket.boardId, counts)
    const column = key(columnNames.get(ticket.columnId)!)
    if (column === workflow.done || column === 'cancelled' || ticket.pullRequest?.state === 'closed') continue
    counts.open++
    if (!ticket.assignee) continue
    const state: WorkState = ticket.columnId === detail.board.reviewColumnId ? 'review' : 'working'
    counts[state]++
    holdings.set(ticket.assignee, [
      ...(holdings.get(ticket.assignee) ?? []),
      {
        id: ticket.id,
        boardId: ticket.boardId,
        boardName: detail.board.name,
        number: ticket.number,
        title: ticket.title,
        column: columnNames.get(ticket.columnId)!,
        state,
        since: stateSince.get(ticket.id) ?? ticket.createdAt,
        waitingSince: ticket.waitingSince,
        approval: ticket.approval,
        pullRequest: ticket.pullRequest && { url: ticket.pullRequest.url, state: ticket.pullRequest.state },
      },
    ])
  }

  const everything = [...activity.values()].flat().sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id - b.id)
  const inRange = everything.filter((entry) => entry.createdAt >= since)
  const boardOf = (ticketId: string) => tickets.find((ticket) => ticket.id === ticketId)!.boardId
  const actions = new Map<string, number>()
  const eventsOn = new Map<string, number>()
  const events = inRange.map((entry) => {
    increment(actions, entry.actor)
    increment(eventsOn, boardOf(entry.ticketId))
    const kind: OverviewEventKind =
      entry.type === 'created' || entry.type === 'comment'
        ? entry.type
        : entry.type === 'moved' && key(entry.data.to) === workflow.done
          ? 'completed'
          : 'update'
    return { at: entry.createdAt, kind, actor: entry.actor, boardId: boardOf(entry.ticketId) }
  })
  const lastActive = new Map<string, string>()
  const boardLast = new Map<string, string>()
  for (const entry of everything) {
    lastActive.set(entry.actor, entry.createdAt)
    boardLast.set(boardOf(entry.ticketId), entry.createdAt)
  }

  const workedOn = new Map<string, Set<string>>()
  const addWorkedOn = (agent: string, boardId: string) =>
    workedOn.set(agent, (workedOn.get(agent) ?? new Set()).add(boardId))
  for (const session of clipped) addWorkedOn(session.agent, session.boardId)
  for (const run of usage) addWorkedOn(run.agent, run.boardId)
  for (const [agent, held] of holdings) for (const ticket of held) addWorkedOn(agent, ticket.boardId)
  const agentBoards = new Map<string, string[]>()
  const hostAgents: string[] = []
  for (const { board, tickets: own } of details) {
    if (!board.agentEnabled) continue
    const worker = agentWorkerName(board)
    hostAgents.push(worker)
    const models = new Set([
      board.agentModel ?? AGENT_DEFAULTS.model,
      board.agentConflictModel ?? AGENT_DEFAULTS.conflictModel,
      board.agentCiModel ?? AGENT_DEFAULTS.ciModel,
      ...own.flatMap((ticket) => (ticket.agentModel ? [ticket.agentModel] : [])),
    ])
    for (const agentModel of models) {
      for (const agentEffort of AGENT_EFFORTS) {
        const name = agentWorkerName({ ...board, agentModel, agentEffort })
        if (name !== worker && !workedOn.get(name)?.has(board.id)) continue
        agentBoards.set(name, [...(agentBoards.get(name) ?? []), board.id])
      }
    }
  }

  const rank = { working: 0, review: 1, idle: 2 }
  const names = new Set([...hostAgents, ...holdings.keys(), ...workedMs.keys(), ...usageBy.keys()])
  const agents = [...names]
    .map((name): OverviewAgent => {
      const held = (holdings.get(name) ?? []).sort(
        (a, b) => rank[a.state] - rank[b.state] || a.since.localeCompare(b.since),
      )
      return {
        name,
        status: held[0]?.state ?? 'idle',
        tickets: held,
        workedMs: workedMs.get(name) ?? 0,
        completed: completedBy.get(name) ?? 0,
        actions: actions.get(name) ?? 0,
        lastActiveAt: lastActive.get(name) ?? null,
        agentOf: agentBoards.get(name) ?? [],
        usage: usageBy.get(name) ?? noUsage(),
      }
    })
    .sort((a, b) => rank[a.status] - rank[b.status] || b.workedMs - a.workedMs || a.name.localeCompare(b.name))

  const measuredAt = iso(now - 4.5)
  const boards = details.map(({ board }) => {
    const counts = boardCounts.get(board.id) ?? { open: 0, working: 0, review: 0 }
    const size = (share: number) => Math.round(share * (0.8 + 0.4 * jitter(board.id)) * 1024 ** 3)
    return {
      id: board.id,
      name: board.name,
      agentEnabled: board.agentEnabled,
      agentName: board.agentName,
      ...counts,
      completed: completedOn.get(board.id) ?? 0,
      events: eventsOn.get(board.id) ?? 0,
      tokens: tokensOn.get(board.id) ?? 0,
      costUsd: costOn.has(board.id) ? round(costOn.get(board.id)!, 6) : null,
      lastActivityAt: boardLast.get(board.id) ?? null,
      disk: {
        attachments: board.id === details[0].board.id ? 100_091 : 0,
        agent: { repo: size(0.41), worktrees: size(board.agentConcurrency ?? 1), state: size(0.02), measuredAt },
      },
    }
  })

  return {
    generatedAt,
    since,
    days,
    totals: {
      boards: boards.length,
      open: sum(boards.map((board) => board.open)),
      working: sum(boards.map((board) => board.working)),
      review: sum(boards.map((board) => board.review)),
      completed: sum(completedOn.values()),
      activeAgents: sum(agents.map((agent) => agent.tickets.filter((held) => held.state === 'working').length)),
      workedMs: sum(workedMs.values()),
      usage: usage.reduce(addUsage, noUsage()),
    },
    agents,
    hiddenAgents: [],
    boards,
    disk: { measuredAt, deletedBoards: 0 },
    events,
    sessions: clipped,
    completions: completions.sort((a, b) => a.at.localeCompare(b.at)),
    usage,
    tickets: ticketUsage,
    routing: storyRouting(states, details),
    settings: settingReport(
      states,
      details.map(({ board }) => board.id),
    ),
    recent: feed.slice(-30).reverse(),
  }
}

/** Claude usage on Maya's Max plan: 62 % of the week used, 35 % of the session, and a reserve of 20 % on both. */
export const storyUsage = (iso: (at: number) => string, now: number): ClaudeUsage =>
  claudeUsage({
    reportedAt: iso(now - 2.6),
    limitsAt: iso(now - 2.6),
    limits: [
      { label: 'Current session', percent: 35, resetsAt: iso(now + 131) },
      { label: 'Week, all models', percent: 62, resetsAt: iso(now + 3 * DAY + 254) },
      { label: 'Week, Opus', percent: 47, resetsAt: iso(now + 3 * DAY + 254) },
    ],
    reserve: { week: 80, session: 80, usageCredits: false },
  })
