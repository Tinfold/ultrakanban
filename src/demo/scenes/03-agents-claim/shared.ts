import type { AgentRun, Ticket, TicketSize } from '@shared/domain'
import { ago, boardDetail } from '../../mock/builders'
import type { Rect } from '../../frame/camera'
import { withBoard, type DemoWorld } from '../../mock/world'
import { space } from '../../stage/tokens'
import { WORKERS } from '../../story/log'
import { BOARD, NUMBERS, TICKETS } from '../../story/ids'
import { columnId, MOMENTS, storyWorld, storyWorldAt } from '../../story/world'

/*
 * What both cuts of the scene share: the world's changes and the targets. The scene opens on the story at `planned`,
 * the plan approved a minute ago and its nine tickets in Todo. Three of them wait for nothing, and agents take those:
 * the app shell first (its ticket asks for sonnet), then the local store (opus) and the connection (Jev's sonnet).
 */

/** The ticket the scene follows: an M with four steps, which its own model and effort give to claude/sonnet/medium. */
export const FIRST = { key: 'appShell', id: TICKETS.appShell, number: NUMBERS.appShell } as const
/** The two that are claimed at the end, in this order. */
export const OTHERS = [
  { id: TICKETS.localStore, number: NUMBERS.localStore, agent: WORKERS.opus.name },
  { id: TICKETS.connection, number: NUMBERS.connection, agent: WORKERS.sonnet.name },
] as const

export const FIRST_AGENT = WORKERS.sonnet.name

export const targets = {
  card: { ticket: FIRST.number },
  /** The card's checklist count, `0/4` to `4/4`. */
  checklist: (done: number) => ({ ticket: FIRST.number, text: `${done}/4` }),
  todo: 'section[aria-label="Todo"]',
  inProgress: 'section[aria-label="In Progress"]',
  /** In Progress's name and count, at the top of the column. */
  inProgressHeader: 'section[aria-label="In Progress"] > :first-child',
} as const

/**
 * What the run says it is doing, a step a beat or two, with the tokens it has used by then: its latest tool call, as
 * the agent loop writes it (`Read: <file>`), over the files of the app shell's ticket.
 */
export const RUN_STEPS = [
  { step: 'Read: src/app/service-worker.ts', tokens: 12_480 },
  { step: 'Read: src/app/service-worker.ts', tokens: 14_920 },
  { step: 'Edit: src/app/service-worker.ts', tokens: 17_310 },
  { step: 'Edit: src/app/service-worker.ts', tokens: 19_870 },
  { step: 'Edit: src/app/boot.ts', tokens: 23_140 },
  { step: 'Edit: src/app/boot.ts', tokens: 25_590 },
  { step: 'Bash: npm test -- service-worker', tokens: 28_260 },
  { step: 'Bash: npm test -- service-worker', tokens: 30_730 },
  { step: 'Edit: e2e/offline.spec.ts', tokens: 33_080 },
  { step: 'Edit: e2e/offline.spec.ts', tokens: 35_450 },
  { step: 'Bash: npx playwright test offline', tokens: 38_910 },
  { step: 'Bash: npx playwright test offline', tokens: 41_630 },
  { step: 'Bash: npm test', tokens: 44_270 },
  { step: 'Bash: npm test', tokens: 46_820 },
  { step: 'Bash: git push -u origin offline/app-shell', tokens: 49_350 },
] as const

/** What the two runs that start at the end say first. */
export const OTHER_RUNS = [
  { step: 'Read: src/store/notes.ts', tokens: 3_140 },
  { step: 'Read: src/sync/connection.ts', tokens: 2_870 },
] as const

/**
 * The story at `planned`, with #62 (pasted tables) a minute and a half on: its run has ended and its pull request is in
 * review, so the board has a free agent for each of the three tickets the scene's agents take (it runs three at once).
 */
export function openingWorld(): DemoWorld {
  const world = storyWorld('planned')
  const later = storyWorldAt(MOMENTS.planned + 2).boardDetails![BOARD]
  const done = later.tickets.find((ticket) => ticket.id === TICKETS.pastedTables)!
  return changeTicket(world, done.id, () => done)
}

const IN_PROGRESS = columnId(BOARD, 'In Progress')

/**
 * The stage px at the bottom of the safe area that the camera leaves to the captions and the scene's scrim: what a
 * beat is about stays above them.
 */
export const CAMERA_ROOM = { long: space(31), short: space(36) } as const

/** The part of the card under its title: its badges, its checklist count and its run. */
export const lowerPart = (card: Rect): Rect => ({ ...card, y: card.y + card.height * 0.4, height: card.height * 0.6 })

/** The top of a rectangle, `height` px of it. */
export const topOf = (rect: Rect, height: number): Rect => ({ ...rect, height: Math.min(rect.height, height) })

/** Changes one ticket of the Lumen board, with everything the board counts worked out again. */
function changeTicket(world: DemoWorld, id: string, change: (ticket: Ticket) => Ticket): DemoWorld {
  const detail = world.boardDetails![BOARD]
  const ticket = detail.tickets.find((other) => other.id === id)
  if (!ticket) throw new Error(`03-agents-claim: no ticket ${id}`)
  const changed = change(ticket)
  const rest = detail.tickets.filter((other) => other !== ticket)
  // A ticket that changes column goes to the bottom of its new one, so that the cards already there stay put.
  const tickets =
    changed.columnId === ticket.columnId ? detail.tickets.map((t) => (t === ticket ? changed : t)) : [...rest, changed]
  return withBoard(world, boardDetail({ ...detail, tickets }))
}

/** An agent takes the ticket: its avatar, still in Todo. */
export const claim = (id: string, agent: string) => (world: DemoWorld) =>
  changeTicket(world, id, (ticket) => ({ ...ticket, assignee: agent }))

/** The claim's loop moves it to In Progress. */
export const start = (id: string) => (world: DemoWorld) =>
  changeTicket(world, id, (ticket) => ({ ...ticket, columnId: IN_PROGRESS }))

/** An agent takes a ticket and its run starts at once, in one update: what the end of the scene shows twice. */
export const claimAndRun = (id: string, agent: string, run: Pick<AgentRun, 'step' | 'tokens'>) => (world: DemoWorld) =>
  changeTicket(world, id, (ticket) => ({
    ...ticket,
    assignee: agent,
    columnId: IN_PROGRESS,
    run: { startedAt: ago({ minutes: 0.2 }), seenAt: ago({}), stopRequested: null, ...run },
  }))

/** The agent's plan: its size on the card. */
export const estimate = (id: string, size: TicketSize) => (world: DemoWorld) =>
  changeTicket(world, id, (ticket) => ({ ...ticket, estimate: size }))

/**
 * A heartbeat of the run: its step and tokens. It started a minute before its first one, so the card says "Running 1m".
 * `seenAt` is always now, or the card would show the run as stalled.
 */
export const heartbeat = (id: string, beat: number) => (world: DemoWorld) =>
  changeTicket(world, id, (ticket) => ({
    ...ticket,
    run: {
      startedAt: ticket.run?.startedAt ?? ago({ minutes: 1 }),
      seenAt: ago({}),
      stopRequested: null,
      ...RUN_STEPS[Math.min(beat, RUN_STEPS.length - 1)],
    },
  }))

/** Ticks the first `done` steps of the ticket's checklist, as the agent does through the API. */
export const tick = (id: string, done: number) => (world: DemoWorld) =>
  changeTicket(world, id, (ticket) => {
    let seen = 0
    const description = ticket.description.replace(/^- \[[ x]\] /gm, () => (seen++ < done ? '- [x] ' : '- [ ] '))
    return { ...ticket, description }
  })
