import type { AgentHost, AgentServices, BoardSummary } from '@shared/domain'

/**
 * The supervisor reports once a poll: every 30 seconds by default, less often with a longer POLL_SECONDS or while it
 * updates. After this long without a report, it is taken to be down, so nothing starts or stops the agents.
 */
export const SUPERVISOR_OFFLINE_MS = 3 * 60_000

/** Whether the supervisor checked in lately, for the Setup page; `serverNow` as in `agentsSwitchState`. */
export const agentsOnline = ({ seenAt }: Pick<AgentHost, 'seenAt'>, serverNow: number) =>
  !!seenAt && serverNow - Date.parse(seenAt) < SUPERVISOR_OFFLINE_MS

/** Switched off or on, and the supervisor hasn't seen to it yet. */
export const agentsSwitching = ({ changedAt, handledAt, reportedAt }: AgentServices) =>
  !!changedAt && !!reportedAt && changedAt !== handledAt

/**
 * What the header's agents button shows, in this order: the supervisor hasn't reported for a while (`offline`), a switch
 * it hasn't seen to yet (`switching`), switched off (`paused`), boards whose loop isn't running (`missing`, by name),
 * boards whose loop runs but can't claim a ticket (`failing`, by name, with why), or all of them running and claiming
 * (`up`). `serverNow` is the server's time now, since `reportedAt` is by its clock.
 */
export type AgentsSwitchState =
  | { kind: 'offline' }
  | { kind: 'switching'; paused: boolean; restart: boolean }
  | { kind: 'paused' }
  | { kind: 'missing'; boards: string[] }
  | { kind: 'failing'; boards: { name: string; message: string; since: string }[] }
  | { kind: 'up'; boards: number }

export function agentsSwitchState(
  services: AgentServices,
  serverNow: number,
  boardName: (id: string) => string | undefined,
): AgentsSwitchState {
  if (!services.reportedAt || serverNow - Date.parse(services.reportedAt) > SUPERVISOR_OFFLINE_MS) {
    return { kind: 'offline' }
  }
  if (agentsSwitching(services)) return { kind: 'switching', paused: services.paused, restart: services.restart }
  if (services.paused) return { kind: 'paused' }
  const missing = services.wanted.filter((id) => !services.running.includes(id))
  if (missing.length) return { kind: 'missing', boards: missing.map((id) => boardName(id) ?? id) }
  // Only the wanted boards' loops: a board switched off or deleted since keeps its last error until it is reported gone.
  const failing = services.claimErrors.filter(({ boardId }) => services.wanted.includes(boardId))
  if (failing.length) {
    return {
      kind: 'failing',
      boards: failing.map(({ boardId, message, since }) => ({ name: boardName(boardId) ?? boardId, message, since })),
    }
  }
  return { kind: 'up', boards: services.wanted.length }
}

/** Whether some board's loop has yet to start or stop, to follow the supervisor closely until it has seen to it. */
export function loopsChanging({ paused, wanted, running }: AgentServices) {
  const due = paused ? [] : wanted
  return due.some((id) => !running.includes(id)) || running.some((id) => !due.includes(id))
}

/**
 * What a board's agent is doing: working on tickets or plans, waiting for one, unable to claim any (`failing`), on but
 * without its loop (`down`: about to start, or it stopped by itself), on its way to stop, off, or held back with every
 * board's (`paused`).
 */
export type BoardAgentState = 'working' | 'idle' | 'failing' | 'down' | 'stopping' | 'off' | 'paused'

export interface BoardAgent {
  board: BoardSummary
  state: BoardAgentState
  /** Why it can't claim a ticket, when `failing`, or `working` on others meanwhile. */
  error: string | null
}

/**
 * The boards whose agent can be switched on or off, `current` first, then those whose agent is on: every one with a
 * repository, but of the archived ones only those that are on. The boards in `kept` come first, in that order and
 * whatever their agent is now, so that a list on screen doesn't change under the pointer as they are switched.
 */
export function boardAgents(
  boards: BoardSummary[],
  services: AgentServices,
  current?: string,
  kept: string[] = [],
): BoardAgent[] {
  const agentOf = (board: BoardSummary): BoardAgent => {
    const running = services.running.includes(board.id)
    const claimError = services.claimErrors.find(({ boardId }) => boardId === board.id)
    let state: BoardAgentState
    if (running && (services.paused || !board.agentEnabled)) state = 'stopping'
    else if (!board.agentEnabled) state = 'off'
    else if (services.paused) state = 'paused'
    else if (!running) state = 'down'
    else if (board.runningCount) state = 'working'
    else state = claimError ? 'failing' : 'idle'
    return { board, state, error: state === 'failing' || state === 'working' ? (claimError?.message ?? null) : null }
  }
  const rank = ({ id, agentEnabled }: BoardSummary) =>
    kept.includes(id) ? kept.indexOf(id) : kept.length + (id === current ? 0 : agentEnabled ? 1 : 2)
  return boards
    .filter(
      (board) =>
        (board.githubRepo || board.localRepoPath) && (board.agentEnabled || !board.archived || kept.includes(board.id)),
    )
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
    .map(agentOf)
}
