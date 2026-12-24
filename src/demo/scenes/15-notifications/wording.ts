import type { Ticket } from '@shared/domain'
import { boardDetail } from '../../mock/builders.ts'
import { withBoard, type DemoWorld } from '../../mock/world.ts'
import { BOARD, NUMBERS, TICKETS } from '../../story/ids.ts'
import { storyWorld } from '../../story/world.ts'

/*
 * The scene's story, without a picture (so that a test can read it): the world it opens on and the banners' wording.
 * The scene opens on the story at `working`, with three agents running and the sync engine waiting for its plan to be
 * approved, on a board that has a place to send its notifications to.
 */

/** Where the Lumen board sends its notifications: an ntfy topic, as the settings' placeholder suggests. */
export const NOTIFY_URL = 'https://ntfy.sh/lumen-maya'

/** The story at `working`, with the board's `notifyUrl` filled in. */
export function openingWorld(): DemoWorld {
  const world = storyWorld('working')
  const detail = world.boardDetails![BOARD]
  return withBoard(world, boardDetail({ ...detail, board: { ...detail.board, notifyUrl: NOTIFY_URL } }))
}

/**
 * What the server puts after a ticket's number in a notification's title, by kind: the `HEADLINES` of
 * `server/notifications.ts` (`shared.test.ts` checks that they are still there).
 */
export const HEADLINES = {
  approval: 'waits for approval of its plan',
  ready: 'is ready to merge',
  question: 'needs an answer',
} as const

export type Banner = { title: string; text: string }

/** A notification's title as the server writes it: `#12 needs an answer: Add dark mode`. */
const titleOf = (ticket: Ticket, kind: keyof typeof HEADLINES) =>
  `#${ticket.number} ${HEADLINES[kind]}: ${ticket.title}`

const ticketOf = (world: DemoWorld, id: string) => {
  const ticket = world.boardDetails![BOARD].tickets.find((other) => other.id === id)
  if (!ticket) throw new Error(`15-notifications: no ticket ${id}`)
  return ticket
}

/**
 * The three notifications the scene shows, in this order, with the story's tickets: the sync engine's plan waits for
 * approval (its message is the plan's size and its text, as `routes/tickets.ts` sends them), a pull request is ready
 * to merge (its message, as `merge-queue.ts` writes it, is the pull request's title and that its checks passed), and
 * an agent asks a question on the conflict dialog's ticket (its message is the comment).
 */
export function banners(world: DemoWorld): readonly [Banner, Banner, Banner] {
  const engine = ticketOf(world, TICKETS.syncEngine)
  const typo = ticketOf(world, TICKETS.trashTypo)
  const conflicts = ticketOf(world, TICKETS.conflicts)
  return [
    { title: titleOf(engine, 'approval'), text: 'L: Push the queue in batches of 50, then pull by cursor.' },
    {
      title: titleOf(typo, 'ready'),
      text: `${typo.pullRequest?.title ?? typo.title}: every check passed and it has no conflicts.`,
    },
    { title: titleOf(conflicts, 'question'), text: 'Which version wins when both devices changed a paragraph?' },
  ]
}

/** The ticket numbers of the three banners, for the tests. */
export const BANNER_TICKETS = [NUMBERS.syncEngine, NUMBERS.trashTypo, NUMBERS.conflicts] as const
