import type { Ticket } from '@shared/domain'
import { around, type Rect } from '../../frame/camera'
import type { useFrameHandle } from '../../frame/use-frame-handle'
import { ago, boardDetail } from '../../mock/builders'
import { withBoard, type DemoWorld } from '../../mock/world'
import { space } from '../../stage/tokens'
import { WORKERS } from '../../story/log'
import { BOARD, NUMBERS, TICKETS } from '../../story/ids'
import { columnId, storyWorldAt } from '../../story/world'

/*
 * What both cuts of the scene share: the world, its changes and the targets. The scene opens on the story a few minutes
 * before `working` (minute 63): the plan's tickets are being built, #66 and #67 wait in Review for their pull requests
 * to merge, and #70 and #71 wait in Todo for #67 ("Blocked by #67"). Three things are rewound from earlier minutes of
 * the same story, so that the scene has something to count up: #65 (back in Review, its pull request open) and the
 * invoices' two sub-tickets #57 and #58 (in Review too).
 */

/** The epic the scene clicks, and what the board is filtered to. */
export const EPIC = 'Offline mode'

/** The two that merge for the epic's progress to grow, in this order (#66 first, then #65). */
export const GROWTH = [TICKETS.appShell, TICKETS.connection] as const

/** The parent with three sub-tickets: Billing's "Show past invoices". It starts at 1/3, and #57, #58 merge in turn. */
export const PARENT = { id: TICKETS.invoices, number: NUMBERS.invoices } as const
export const SUBTICKETS = [TICKETS.invoiceDownload, TICKETS.invoiceStates] as const

/** The agent that comes back to the parent: its own model asks for sonnet. */
export const PARENT_AGENT = WORKERS.sonnet.name

/** The blocked card, "Blocked by #67", which the plan gave to opus; and the blocker that merges. */
export const BLOCKED = { id: TICKETS.conflicts, number: NUMBERS.conflicts, agent: WORKERS.opus.name } as const
export const BLOCKER = { id: TICKETS.offlineQueue, number: NUMBERS.offlineQueue } as const

const DONE = columnId(BOARD, 'Done')
const IN_PROGRESS = columnId(BOARD, 'In Progress')

const header = (column: string) => `section[aria-label="${column}"] > :first-child`

export const targets = {
  /** The epic bar, with its chips. */
  bar: '[aria-label="Epics"]',
  /** The chip of the epic the cursor clicks: its name and progress, `Offline mode 3/7`. */
  epic: { role: 'button', name: EPIC },
  card: (number: number) => ({ ticket: number }),
  todo: 'section[aria-label="Todo"]',
  inProgress: 'section[aria-label="In Progress"]',
  review: 'section[aria-label="Review"]',
  inProgressHeader: header('In Progress'),
  /** The "Blocked by #67" mark on the blocked card. */
  blockedMark: { ticket: BLOCKED.number, text: `Blocked by #${BLOCKER.number}` },
  /** The sub-ticket count on the parent, `1/3` to `3/3`. */
  count: (done: number) => ({ ticket: PARENT.number, text: `${done}/3` }),
} as const

/** The stage px at the bottom of the safe area that the camera leaves to the captions and the scene's scrim. */
export const CAMERA_ROOM = { long: space(31), short: space(36) } as const

/** How much of the filtered board a shot shows from the top of its columns, in the app's px: a header and three cards. */
const COLUMN_TOP = 400

type Handle = ReturnType<typeof useFrameHandle>

/** The left part of the epic bar, from its label to its last chip, as the first close shot has it (frame's px). */
export function barShot(app: Handle, width: number): Rect | null {
  const bar = app.rectInFrame(targets.bar)
  return bar && { ...bar, width: Math.min(bar.width, width) }
}

/** The board's columns from Todo to Review, from their tops: what the filtered board shows (frame's px). */
export function columnsShot(app: Handle): Rect | null {
  const both = around([app.rectInFrame(targets.todo), app.rectInFrame(targets.review)])
  return both && { ...both, height: Math.min(both.height, COLUMN_TOP) }
}

/**
 * The story at minute 63 with #65, #57 and #58 as they were earlier: their pull requests still open. `first` is the
 * ticket that leads Todo, where the shot of it starts at the top of the column: the parent in the long cut, the blocked
 * card in the short one (the frame is 720 px high, and a card lower in the column would be cut by its edge).
 */
export function openingWorld(first: string = PARENT.id): DemoWorld {
  const world = storyWorldAt(63)
  const earlier = (minute: number, id: string) =>
    storyWorldAt(minute).boardDetails![BOARD].tickets.find((ticket) => ticket.id === id)!
  const rewound = new Map<string, Ticket>([
    [TICKETS.connection, earlier(45, TICKETS.connection)],
    [TICKETS.invoiceDownload, earlier(32, TICKETS.invoiceDownload)],
    [TICKETS.invoiceStates, earlier(47, TICKETS.invoiceStates)],
  ])
  const detail = world.boardDetails![BOARD]
  const tickets = detail.tickets.map((ticket) => rewound.get(ticket.id) ?? ticket)
  const lead = tickets.find((ticket) => ticket.id === first)!
  const rest = tickets.filter((ticket) => ticket !== lead)
  const top = rest.findIndex((ticket) => ticket.columnId === lead.columnId)
  const ordered = [...rest.slice(0, top), lead, ...rest.slice(top)]
  return withBoard(world, boardDetail({ ...detail, tickets: ordered }))
}

/**
 * Changes one ticket of the Lumen board, with everything the board counts worked out again. A ticket that changes
 * column goes to the top of its new one, where the newest card is.
 */
function changeTicket(world: DemoWorld, id: string, change: (ticket: Ticket) => Ticket): DemoWorld {
  const detail = world.boardDetails![BOARD]
  const ticket = detail.tickets.find((other) => other.id === id)
  if (!ticket) throw new Error(`11-epics: no ticket ${id}`)
  const changed = change(ticket)
  let tickets = detail.tickets.map((other) => (other === ticket ? changed : other))
  if (changed.columnId !== ticket.columnId) {
    const rest = detail.tickets.filter((other) => other !== ticket)
    const first = rest.findIndex((other) => other.columnId === changed.columnId)
    tickets = first < 0 ? [...rest, changed] : [...rest.slice(0, first), changed, ...rest.slice(first)]
  }
  return withBoard(world, boardDetail({ ...detail, tickets }))
}

/** The ticket's pull request is merged: its card goes to Done, and what counts it (an epic, a parent) counts it. */
export const merge = (id: string) => (world: DemoWorld) =>
  changeTicket(world, id, (ticket) => ({
    ...ticket,
    columnId: DONE,
    movedAt: ago({}),
    autoMergeWait: null,
    pullRequest: ticket.pullRequest && { ...ticket.pullRequest, state: 'merged', conflicts: false, checkedAt: ago({}) },
  }))

/** An agent takes the ticket: its avatar, still in Todo. */
export const claim = (id: string, agent: string) => (world: DemoWorld) =>
  changeTicket(world, id, (ticket) => ({ ...ticket, assignee: agent }))

/** An agent takes the parent and its run starts at once, in one update: the card goes to In Progress with its run. */
export const claimAndRun = (id: string, agent: string) => (world: DemoWorld) =>
  changeTicket(world, id, (ticket) => ({
    ...ticket,
    assignee: agent,
    columnId: IN_PROGRESS,
    movedAt: ago({}),
    run: {
      startedAt: ago({ minutes: 0.2 }),
      seenAt: ago({}),
      stopRequested: null,
      step: 'Read: src/settings/BillingPage.tsx',
      tokens: 2_640,
    },
  }))
