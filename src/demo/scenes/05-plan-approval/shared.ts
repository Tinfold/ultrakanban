import type { Ticket } from '@shared/domain'
import { ago, boardDetail } from '../../mock/builders'
import type { Handlers } from '../../mock/router'
import type { Rect } from '../../frame/camera'
import { withBoard, type DemoWorld } from '../../mock/world'
import { space } from '../../stage/tokens'
import { BOARD, NUMBERS, TICKETS } from '../../story/ids'
import { storyWorld } from '../../story/world'

/*
 * What both cuts of the scene share: the world, what approving does to it, and the targets. The scene opens on the
 * story at `working`, where the sync engine's agent has estimated the ticket at size L and the board holds its plan
 * for approval (the badge on the card, the panel in the ticket).
 */

export const TICKET = { id: TICKETS.syncEngine, number: NUMBERS.syncEngine } as const

/** The phone's frame opens on the ticket, as a link to it would. */
export const TICKET_ROUTE = `/b/${BOARD}?ticket=${TICKET.id}`

export const targets = {
  card: { ticket: TICKET.number },
  /** The badge that says the agent waits for an approval. */
  badge: { ticket: TICKET.number, text: 'Awaiting approval' },
  dialog: { role: 'dialog' },
  /** The approval panel of the open ticket. */
  panel: 'section[aria-labelledby="plan-approval-heading"]',
  approve: { role: 'button', name: 'Approve plan' },
  /** The run line of the card, once the run has started. */
  run: { ticket: TICKET.number, text: 'Running' },
} as const

/** The stage px at the bottom of the safe area that the camera leaves to the captions: what a beat is about is above. */
export const CAMERA_ROOM = { long: space(31), short: space(36) } as const

/** The top of a rectangle, `height` px of it. */
export const topOf = (rect: Rect, height: number): Rect => ({ ...rect, height: Math.min(rect.height, height) })

/** Changes the scene's ticket, with everything the board counts worked out again. */
function changeTicket(world: DemoWorld, change: (ticket: Ticket) => Ticket): DemoWorld {
  const detail = world.boardDetails![BOARD]
  const ticket = detail.tickets.find((other) => other.id === TICKET.id)
  if (!ticket) throw new Error(`05-plan-approval: no ticket ${TICKET.id}`)
  const tickets = detail.tickets.map((other) => (other === ticket ? change(ticket) : other))
  return withBoard(world, boardDetail({ ...detail, tickets }))
}

/**
 * The story at `working`, with the sync engine's card on top of In Progress. In the story it is the third card there,
 * at the bottom of the desktop frame, where the app's toast ("Plan approved; the agent will carry on") stands over it
 * for the rest of the scene once the plan is approved: the end would show the toast instead of the card's run line.
 */
export function openingWorld(): DemoWorld {
  const world = storyWorld('working')
  const detail = world.boardDetails![BOARD]
  const ticket = detail.tickets.find((other) => other.id === TICKET.id)
  if (!ticket) throw new Error(`05-plan-approval: no ticket ${TICKET.id}`)
  const tickets = [ticket, ...detail.tickets.filter((other) => other !== ticket)]
  return withBoard(world, boardDetail({ ...detail, tickets }))
}

/** What the server does when a person approves: the plan is approved, the agent no longer waits. */
const approved = (ticket: Ticket): Ticket => ({ ...ticket, approval: 'approved', waitingSince: null })

/** The agent's run starts a moment after the approval: its first step, a few seconds in. */
export const startRun = (world: DemoWorld) =>
  changeTicket(world, (ticket) => ({
    ...ticket,
    run: { startedAt: ago({}), seenAt: ago({}), stopRequested: null, step: 'Read: src/sync/engine.ts', tokens: 2_140 },
  }))

/** Answers to the writes of the scene: the approval. */
export const handlers: Handlers = {
  'POST /tickets/:id/approve': ({ params, world, update }) => {
    if (params.id !== TICKET.id) return { status: 404 }
    update((current) => changeTicket(current, approved))
    const ticket = changeTicket(world, approved).boardDetails![BOARD].tickets.find(({ id }) => id === TICKET.id)
    return { status: 200, json: ticket }
  },
}
