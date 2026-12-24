import type { AgentApiKeyChange } from '../../shared/domain.ts'
import type { ReportAgentApiKeyInput } from '../../shared/schemas.ts'
import { now } from '../db.ts'
import { conflict } from '../errors.ts'

/**
 * How long a key waits for the supervisor to take it, or for how saving it went. The supervisor looks every few seconds,
 * though an update of ultrakanban can keep it busy for minutes.
 */
export const AGENT_API_KEY_TIMEOUT_MS = 5 * 60_000

/**
 * The change under way or last made, and the key it saves. In memory only: the API has no logins, and a key in the
 * database would stay in its files and backups. A restart of the server drops it, and the page then shows none.
 */
let change: AgentApiKeyChange | null = null
let key: string | null = null
let timeout: NodeJS.Timeout | undefined

function expire() {
  key = null
  if (change?.state !== 'requested' && change?.state !== 'applying') return
  const message =
    change.state === 'requested'
      ? 'The agent supervisor didn’t pick it up. Check that the agents run and are up to date, then try again.'
      : 'The agent supervisor didn’t say how it went. Try again.'
  change = { ...change, state: 'failed', message }
}

function startTimeout() {
  clearTimeout(timeout)
  timeout = setTimeout(expire, AGENT_API_KEY_TIMEOUT_MS).unref()
}

/** The latest change, never with its key. */
export const getAgentApiKeyChange = () => change

/** Asks the supervisor to save `newKey`, or to remove the saved key with null; in place of a change still waiting. */
export function requestAgentApiKeyChange(newKey: string | null) {
  key = newKey
  change = { action: newKey ? 'save' : 'remove', state: 'requested', message: null, requestedAt: now() }
  startTimeout()
}

/** Hands the change to the supervisor with its key, once: from then on the board doesn't have the key any more. */
export function takeAgentApiKeyChange(): AgentApiKeyChange & { key: string | null } {
  if (change?.state !== 'requested')
    throw conflict('api_key_not_requested', 'No API key is waiting to be saved or removed')
  change = { ...change, state: 'applying' }
  startTimeout()
  const taken = { ...change, key }
  key = null
  return taken
}

export function reportAgentApiKeyChange({ state, message }: ReportAgentApiKeyInput): AgentApiKeyChange {
  if (change?.state !== 'applying') throw conflict('api_key_not_requested', 'No API key is being saved or removed')
  clearTimeout(timeout)
  change = { ...change, state, message: message ?? null }
  return change
}
