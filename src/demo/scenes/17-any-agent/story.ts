import type { Ticket } from '@shared/domain'
import { boardDetail } from '../../mock/builders.ts'
import { withBoard, type DemoWorld } from '../../mock/world.ts'
import { BOARD, NUMBERS, TICKETS } from '../../story/ids.ts'
import { WORKERS } from '../../story/log.ts'
import { columnId, storyWorld } from '../../story/world.ts'

/*
 * The scene's story, without a picture (so that a test can read it): the request an agent that isn't Claude Code makes,
 * the answer the board gives, and the world's change that the answer is. The scene opens on the story at `planned`, the
 * plan approved and its nine tickets in Todo, and codex takes the next one.
 */

/** The ticket that `claim-next` hands out: of Todo's, the highest priority and then the first in the column. */
export const CLAIMED = { id: TICKETS.localStore, number: NUMBERS.localStore } as const

/** The agent, named as the story's other cards (and `GET /api/…/overview`) name it. */
export const AGENT = WORKERS.codex.name

/** The column it takes from and the one it moves the ticket to, as the board's columns are named. */
export const FROM = 'Todo'
export const TO = 'In Progress'

/** What an agent sends to take the next ticket, `docs/API.md`'s "Take the next ticket" with the story's names. */
export const REQUEST_BODY = { agent: AGENT, column: FROM, moveTo: TO } as const
export const COMMAND = `curl -X POST $KANBAN/api/boards/$BOARD/tickets/claim-next -d '${JSON.stringify(REQUEST_BODY)}'`

/** The story at `planned`. */
export const openingWorld = (): DemoWorld => storyWorld('planned')

/**
 * What the board answers, shortened: the ticket's `number`, `title` and `assignee` as the server's `Ticket` has them,
 * with the rest of its fields left out (`…`).
 */
export function answer(world: DemoWorld): string {
  const { number, title } = ticketOf(world)
  return `{"number":${number},"title":${JSON.stringify(title)},"assignee":${JSON.stringify(AGENT)},…}`
}

const IN_PROGRESS = columnId(BOARD, TO)

function ticketOf(world: DemoWorld): Ticket {
  const ticket = world.boardDetails![BOARD].tickets.find(({ id }) => id === CLAIMED.id)
  if (!ticket) throw new Error(`17-any-agent: no ticket ${CLAIMED.id}`)
  return ticket
}

/**
 * The claim, as one update: the ticket has the agent and is in In Progress, at the bottom of the column as a ticket
 * that moves there is (`moveTo` of `claim-next`).
 */
export function claimed(world: DemoWorld): DemoWorld {
  const detail = world.boardDetails![BOARD]
  const ticket = ticketOf(world)
  const rest = detail.tickets.filter((other) => other !== ticket)
  const moved = { ...ticket, assignee: AGENT, columnId: IN_PROGRESS }
  return withBoard(world, boardDetail({ ...detail, tickets: [...rest, moved] }))
}
