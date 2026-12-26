import { transaction } from './db.ts'
import { listDueTickets, repeatTicket, SCHEDULE_ACTOR } from './store/tickets.ts'

const INTERVAL_MS = 60_000

/**
 * Sends the repeating tickets whose time has come back to be worked again (see `repeatTicket`), each in a transaction
 * of its own, so that one that can't be sent back doesn't hold up the others. A ticket that came due several times
 * while the server was off is sent back once.
 */
export function sendDueTicketsBack(at = new Date()) {
  for (const { id, number } of listDueTickets(at)) {
    try {
      transaction(() => repeatTicket(id, SCHEDULE_ACTOR))
    } catch (error) {
      console.warn(`Sending repeating ticket #${number} (${id}) back failed: ${(error as Error).message}`)
    }
  }
}

/** Sends due repeating tickets back now, and from then on every minute. */
export function startRepeats() {
  const run = () => {
    try {
      sendDueTicketsBack()
    } catch (error) {
      console.warn(`Looking for repeating tickets failed: ${(error as Error).message}`)
    }
  }
  run()
  setInterval(run, INTERVAL_MS).unref()
}
