import { parseChecklist } from '../../shared/checklist.ts'
import {
  AGENT_DEFAULTS,
  type AgentEffort,
  HISTORY_MIN_TICKETS,
  parseWorkerName,
  ROUTING_MIN_FINISHED,
  ROUTING_MIN_SETTING_TICKETS,
  ROUTING_SOURCES,
  type RoutedSource,
  type RoutingComparison,
  type RoutingSource,
  type RoutingSourceStats,
  type RunRouting,
  type Ticket,
  type TokenCounts,
  weightedTokens,
  workerSetting,
} from '../../shared/domain.ts'
import { now, sql, transaction } from '../db.ts'
import { getBoard } from './boards.ts'
import { decidedTickets, suggestAgent } from './suggestions.ts'
import { getTicket } from './tickets.ts'

interface RouteRow {
  ticket_id: string
  source: string
  model: string
  effort: AgentEffort
  default_model: string
  default_effort: AgentEffort
  history_model: string | null
  history_effort: AgentEffort | null
  created_at: string
}

/** Whether a stored source is one there is today: old databases can name one that was removed. */
export const isRoutingSource = (source: string | null): source is RoutingSource =>
  (ROUTING_SOURCES as readonly (string | null)[]).includes(source)

type Setting = { model: string; effort: string }

const sameSetting = (a: Setting, b: Setting) => a.model === b.model && a.effort === b.effort
const settingKey = (setting: Setting) => `${setting.model}/${setting.effort}`

/** The model and effort the board's agent works tickets at when they don't name their own. */
function boardDefault(boardId: string): { model: string; effort: AgentEffort } {
  const board = getBoard(boardId)
  return { model: board.agentModel ?? AGENT_DEFAULTS.model, effort: board.agentEffort ?? AGENT_DEFAULTS.effort }
}

/** The history suggestion's pick for the ticket, when it is built on enough similar tickets to route with. */
function historyPick(ticket: Ticket): { model: string; effort: AgentEffort } | null {
  const { suggestion } = suggestAgent(ticket.boardId, {
    title: ticket.title,
    tag: ticket.tagIds,
    steps: parseChecklist(ticket.description).length,
    estimate: ticket.estimate ?? undefined,
  })
  return suggestion && suggestion.tickets >= HISTORY_MIN_TICKETS
    ? { model: suggestion.model, effort: suggestion.effort }
    : null
}

/** Records how a ticket that was just claimed is routed, in its own transaction: a claim doesn't fail over it. */
export function routeClaim(ticketId: string) {
  try {
    transaction(() => saveRoute(ticketId))
  } catch (error) {
    console.warn(`Routing ticket ${ticketId}: ${(error as Error).message}`)
  }
}

/**
 * Records the setting a claimed ticket is worked at and where it came from (its own setting, with the board's default
 * for what it leaves out), and what the board's default and the history suggestion picked, so they can be compared.
 */
function saveRoute(ticketId: string) {
  const ticket = getTicket(ticketId)
  const fallback = boardDefault(ticket.boardId)
  const history = historyPick(ticket)
  sql.run(
    `INSERT OR REPLACE INTO ticket_routes
       (ticket_id, source, model, effort, default_model, default_effort, history_model, history_effort, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ticket.id,
    ticket.agentModel !== null || ticket.agentEffort !== null ? 'ticket' : 'default',
    ticket.agentModel ?? fallback.model,
    ticket.agentEffort ?? fallback.effort,
    fallback.model,
    fallback.effort,
    history?.model ?? null,
    history?.effort ?? null,
    now(),
  )
}

/**
 * How a run by `agent` on the ticket was routed: by the source the ticket's route says, when it worked at that
 * setting; else by the ticket's own setting or the board's default, whichever it worked at. Null for runs of another
 * agent than the board's, and ones at a setting no source picked (someone ran it by hand at another one).
 */
export function runRouting(ticketId: string, agent: string): RunRouting | null {
  const setting = workerSetting(agent)
  if (!setting) return null
  const ticket = getTicket(ticketId)
  if (parseWorkerName(agent)?.agent !== (getBoard(ticket.boardId).agentName ?? AGENT_DEFAULTS.name)) return null
  const route = sql.get<RouteRow>('SELECT * FROM ticket_routes WHERE ticket_id = ?', ticketId)
  if (route && isRoutingSource(route.source) && sameSetting(route, setting)) return { source: route.source }
  const fallback = boardDefault(ticket.boardId)
  const own = { model: ticket.agentModel ?? fallback.model, effort: ticket.agentEffort ?? fallback.effort }
  if ((ticket.agentModel !== null || ticket.agentEffort !== null) && sameSetting(own, setting)) {
    return { source: 'ticket' }
  }
  return sameSetting(fallback, setting) ? { source: 'default' } : null
}

interface UsageRow {
  ticket_id: string
  agent: string
  input_tokens: number
  output_tokens: number
  cache_read_tokens: number
  cache_write_tokens: number
  cost_usd: number | null
}

const counts = (row: UsageRow): TokenCounts => ({
  inputTokens: row.input_tokens,
  outputTokens: row.output_tokens,
  cacheReadTokens: row.cache_read_tokens,
  cacheWriteTokens: row.cache_write_tokens,
})

/** What a ticket's runs cost: in US dollars, null unless every run reported a cost, and in weighted tokens. */
interface Cost {
  costUsd: number | null
  weightedTokens: number
}

/** How a decided ticket went: whether it was finished (1 or 0, or a success rate when estimated) and its cost. */
interface Outcome extends Cost {
  finished: number
}

/** Tickets decided at one setting, added up. */
interface SettingTotals extends Cost {
  tickets: number
  finished: number
}

type SourceTotals = Omit<RoutingSourceStats, 'source' | 'successRate' | 'costPerFinished'>

const ROUTED_SOURCES: readonly RoutedSource[] = ['history', 'default']

const noTotals = (): SourceTotals => ({
  tickets: 0,
  picked: 0,
  worked: 0,
  unmeasured: 0,
  finished: 0,
  costUsd: 0,
  weightedTokens: 0,
})

const addCost = (total: number | null, cost: number | null) => (total === null || cost === null ? null : total + cost)

/** Adds how the board's routed tickets would have gone at each source's picks to `totals`. */
function addBoard(boardId: string, totals: Record<RoutedSource, SourceTotals>) {
  const board = getBoard(boardId)
  const agent = board.agentName ?? AGENT_DEFAULTS.name
  const finished = new Map(decidedTickets(boardId).map((row) => [row.id, !!row.finished]))

  // Each decided ticket's cost over all its runs, and the tokens of each agent name that worked it.
  const costs = new Map<string, Cost>()
  const workers = new Map<string, Map<string, number>>()
  for (const row of sql.all<UsageRow>(
    `SELECT ticket_id, agent, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd
     FROM token_usage WHERE board_id = ? AND ticket_id IS NOT NULL`,
    boardId,
  )) {
    if (!finished.has(row.ticket_id)) continue
    const weighted = weightedTokens(counts(row))
    const cost = costs.get(row.ticket_id) ?? { costUsd: 0, weightedTokens: 0 }
    costs.set(row.ticket_id, {
      costUsd: addCost(cost.costUsd, row.cost_usd),
      weightedTokens: cost.weightedTokens + weighted,
    })
    const byAgent = workers.get(row.ticket_id) ?? new Map<string, number>()
    byAgent.set(row.agent, (byAgent.get(row.agent) ?? 0) + weighted)
    workers.set(row.ticket_id, byAgent)
  }

  // As in the history suggestion, the setting of the worker that used the most tokens on a ticket did most of its
  // work, and tickets another agent did most of the work on are left out.
  const outcomes = new Map<string, { setting: Setting; outcome: Outcome }>()
  const settings = new Map<string, SettingTotals>()
  for (const [ticketId, byAgent] of workers) {
    const main = [...byAgent]
      .filter(([name]) => workerSetting(name))
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]
    if (!main || parseWorkerName(main[0])?.agent !== agent) continue
    const setting = workerSetting(main[0])!
    const outcome = { finished: finished.get(ticketId) ? 1 : 0, ...costs.get(ticketId)! }
    outcomes.set(ticketId, { setting, outcome })
    const key = settingKey(setting)
    const stats = settings.get(key) ?? { tickets: 0, finished: 0, costUsd: 0, weightedTokens: 0 }
    settings.set(key, {
      tickets: stats.tickets + 1,
      finished: stats.finished + outcome.finished,
      costUsd: addCost(stats.costUsd, outcome.costUsd),
      weightedTokens: stats.weightedTokens + outcome.weightedTokens,
    })
  }

  /** How a ticket worked at `actual` would have gone at `pick`: as it went, or at the board's average for the pick. */
  const outcomeAt = (pick: Setting, actual: { setting: Setting; outcome: Outcome }): Outcome | null => {
    if (sameSetting(pick, actual.setting)) return actual.outcome
    const stats = settings.get(settingKey(pick))
    if (!stats || stats.tickets < ROUTING_MIN_SETTING_TICKETS) return null
    return {
      finished: stats.finished / stats.tickets,
      costUsd: stats.costUsd === null ? null : stats.costUsd / stats.tickets,
      weightedTokens: stats.weightedTokens / stats.tickets,
    }
  }

  for (const route of sql.all<RouteRow>(
    'SELECT * FROM ticket_routes WHERE ticket_id IN (SELECT id FROM tickets WHERE board_id = ?)',
    boardId,
  )) {
    const actual = outcomes.get(route.ticket_id)
    if (!actual) continue
    const fallback = { model: route.default_model, effort: route.default_effort }
    const history = route.history_model ? { model: route.history_model, effort: route.history_effort! } : null
    // Each source's own pick, and the one it would have routed with: the board's default when it has none.
    const picks: Record<RoutedSource, [Setting | null, Setting]> = {
      history: [history, history ?? fallback],
      default: [fallback, fallback],
    }
    for (const source of ROUTED_SOURCES) {
      const [own, pick] = picks[source]
      const total = totals[source]
      if (own) total.picked++
      const outcome = outcomeAt(pick, actual)
      if (!outcome) {
        total.unmeasured++
        continue
      }
      total.tickets++
      if (sameSetting(pick, actual.setting)) total.worked++
      total.finished += outcome.finished
      total.costUsd = addCost(total.costUsd, outcome.costUsd)
      total.weightedTokens += outcome.weightedTokens
    }
  }
}

const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places

/**
 * Compares routing sources on the boards' tickets that were decided since routing was recorded: the cost per finished
 * ticket had the history suggestion or the default picked every setting. A ticket
 * worked at the setting a source picked counts as it went, one worked at another setting at the board's average for
 * the pick. Costs are in US dollars when every counted run reported one, else in tokens weighted by kind.
 */
export function compareRouting(boardIds: string[]): RoutingComparison {
  const totals = { history: noTotals(), default: noTotals() }
  for (const boardId of boardIds) addBoard(boardId, totals)

  const compared = ROUTED_SOURCES.filter((source) => source === 'default' || totals[source].picked > 0)
  const unit = compared.every((source) => totals[source].costUsd !== null) ? 'usd' : 'tokens'
  const sources = compared
    .map((source): RoutingSourceStats => {
      const total = totals[source]
      const cost = unit === 'usd' ? total.costUsd! : total.weightedTokens
      return {
        source,
        ...total,
        finished: round(total.finished, 2),
        successRate: total.tickets ? round(total.finished / total.tickets, 3) : null,
        costUsd: total.costUsd === null ? null : round(total.costUsd, 6),
        weightedTokens: Math.round(total.weightedTokens),
        costPerFinished: total.finished ? round(cost / total.finished, unit === 'usd' ? 6 : 0) : null,
      }
    })
    .sort((a, b) => (a.costPerFinished ?? Infinity) - (b.costPerFinished ?? Infinity) || 0)
  const settled =
    sources.length > 1 &&
    sources.every((source) => source.costPerFinished !== null && source.finished >= ROUTING_MIN_FINISHED)
  return {
    unit,
    sources,
    verdict: settled ? sources[0].source : null,
  }
}
