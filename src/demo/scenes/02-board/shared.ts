import type { CreateTicketInput } from '@shared/schemas'
import type { Rect } from '../../frame/camera'
import { ticket as buildTicket, boardDetail, ago } from '../../mock/builders'
import type { Handlers } from '../../mock/router'
import { withBoard, type DemoWorld } from '../../mock/world'
import { space } from '../../stage/tokens'
import { BOARD, NUMBERS, TICKETS } from '../../story/ids'
import { columnId, storyWorld } from '../../story/world'

/*
 * What both cuts of the scene share. The scene opens on the story at `planned` (the plan approved, its tickets in
 * Todo): a board with three columns that have something in them. The long cut files a new ticket through the app's own
 * dialog and takes it to In Progress; the short cut takes #70 there.
 */

/** The title the long cut types, which the search for "sync" then finds. */
export const NEW_TITLE = 'Fix the sync badge on iPad'
export const SEARCH = 'sync'

/** The ticket with something on each part of its card: priority, due date, epic and tag. */
export const RICH = { id: TICKETS.proration, number: NUMBERS.proration } as const
/** The ticket the short cut takes to In Progress: the first of Todo: a high priority with its tags. */
export const SHORT_CARD = { id: TICKETS.localStore, number: NUMBERS.localStore } as const

/** The first of the scene's tickets that a person created: its number is the next one on the board. */
export const NEW_NUMBER = 73

export const openingWorld = (): DemoWorld => storyWorld('planned')

const IN_PROGRESS = columnId(BOARD, 'In Progress')

/** An element of the rich card, by a selector inside it: the camera and the callouts point at these. */
const inCard = (id: string, selector: string) => `[data-ticket-id="${id}"] ${selector}`

export const targets = {
  /** The new ticket's card, once the world has it. */
  newCard: { ticket: NEW_NUMBER },
  rich: { ticket: RICH.number },
  /** The priority icon: the first icon on the card. */
  priority: inCard(RICH.id, 'svg'),
  tag: { ticket: RICH.number, text: 'bug' },
  /** Its due date, which is red once it has passed. */
  due: inCard(RICH.id, '[class*="text-red-"]'),
  epic: { ticket: RICH.number, text: 'Billing' },
  dialog: { role: 'dialog' },
  search: { role: 'textbox', name: 'Search tickets' },
  title: { role: 'textbox', name: 'Title' },
  backlog: 'section[aria-label="Backlog"]',
  todo: 'section[aria-label="Todo"]',
  inProgress: 'section[aria-label="In Progress"]',
  inProgressHeader: 'section[aria-label="In Progress"] > :first-child',
  short: { ticket: SHORT_CARD.number },
  /** Its priority icon and its tags, a row of the card each. */
  shortPriority: inCard(SHORT_CARD.id, 'svg'),
} as const

/** The stage px at the bottom of the safe area that the camera leaves to the captions and the scene's scrim. */
export const CAMERA_ROOM = { long: space(31), short: space(36) } as const

/** The part of the card under its title: its badges and its tags. */
export const lowerPart = (card: Rect): Rect => ({ ...card, y: card.y + card.height * 0.4, height: card.height * 0.6 })

/** A rectangle's centre, `height` px of its top: the strip of a column where its cards come in. */
export const topOf = (rect: Rect, height: number): Rect => ({ ...rect, height: Math.min(rect.height, height) })

/**
 * The handlers of the writes the scene makes. Creating a ticket (the app's dialog sends `POST /boards/:id/tickets`)
 * adds it to the board, in the column the dialog says, and answers with it, as the server does.
 */
export const handlers: Handlers = {
  'POST /boards/:boardId/tickets': ({ body, world, update }) => {
    const input = body as CreateTicketInput
    const detail = world.boardDetails![BOARD]
    const created = buildTicket({
      id: 'lumen-new-ticket',
      boardId: BOARD,
      columnId: input.column ?? detail.columns[0].id,
      number: Math.max(...detail.tickets.map(({ number }) => number)) + 1,
      title: input.title,
      description: input.description ?? '',
      priority: input.priority ?? 'none',
      createdAt: ago({}),
      updatedAt: ago({}),
      movedAt: ago({}),
    })
    update((now) => {
      const current = now.boardDetails![BOARD]
      return withBoard(now, boardDetail({ ...current, tickets: [created, ...current.tickets] }))
    })
    return { status: 201, json: created }
  },
}

/** Changes one ticket of the Lumen board, with everything the board counts worked out again. */
function changeTicket(world: DemoWorld, find: (ticket: DemoTicket) => boolean, change: (t: DemoTicket) => DemoTicket) {
  const detail = world.boardDetails![BOARD]
  const found = detail.tickets.find(find)
  if (!found) throw new Error('02-board: the ticket to move is not on the board')
  const changed = change(found)
  const rest = detail.tickets.filter((other) => other !== found)
  // A ticket that changes column goes to the bottom of its new one, so that the cards already there stay put.
  const tickets = [...rest, changed]
  return withBoard(world, boardDetail({ ...detail, tickets }))
}

type DemoTicket = ReturnType<typeof buildTicket>

/** A person takes the ticket (by its number) to In Progress: the card lands at the bottom of that column. */
export const toInProgress = (number: number) => (world: DemoWorld) =>
  changeTicket(
    world,
    (ticket) => ticket.number === number,
    (ticket) => ({ ...ticket, columnId: IN_PROGRESS, movedAt: ago({}) }),
  )
