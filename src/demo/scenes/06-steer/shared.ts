import { useState } from 'react'
import type { Ticket } from '@shared/domain'
import type { Rect } from '../../frame/camera'
import { ago, boardDetail, commentEntry } from '../../mock/builders'
import type { Handlers } from '../../mock/router'
import { withBoard, type DemoWorld } from '../../mock/world'
import type { useFrameHandle } from '../../frame/use-frame-handle'
import { useLoading } from '../../stage/clock'
import { space } from '../../stage/tokens'
import { BOARD, NUMBERS, PERSON, TICKETS } from '../../story/ids'
import { WORKERS } from '../../story/log'
import { storyWorld } from '../../story/world'

/*
 * What both cuts of the scene share. The scene opens on the story at `working` (three agents at work) and follows #69,
 * the notebooks to keep offline, which claude/sonnet/medium is working. Maya comments on it ("Use IndexedDB, not
 * localStorage."); the agent reads the comment at once and answers; then she stops a run from the board.
 */

/** The ticket the scene follows. */
export const STEERED = { id: TICKETS.pinNotebooks, number: NUMBERS.pinNotebooks } as const
export const AGENT = WORKERS.sonnet.name

/** What Maya writes, and what the agent answers. */
export const COMMENT = 'Use IndexedDB, not localStorage.'
export const REPLY = 'Switched to IndexedDB, tests updated.'

/** The step the run shows while it reads the comment: the agent loop's own words for it. */
export const READING = 'Reading your comment'
/** What the run does before the comment, and after the reply. */
const BEFORE = { step: 'Edit: src/onboarding/OfflineStep.tsx', tokens: 661_812 } as const
const AFTER = { step: 'Edit: src/onboarding/OfflineStep.tsx', tokens: 668_240 } as const

export const targets = {
  card: { ticket: STEERED.number },
  dialog: { role: 'dialog' },
  /** The ticket's activity, the agent's run at its end, and the box a comment is typed in. */
  activity: 'section[aria-labelledby="activity-heading"]',
  composer: 'textarea[placeholder^="Leave a comment"]',
  /** The agent's run at the end of the activity: its step, as the app words it. */
  liveRun: 'section[aria-labelledby="activity-heading"] > ol > li:last-child',
  /** The agent's answer: the entry before the run's. */
  answer: 'section[aria-labelledby="activity-heading"] > ol > li:nth-last-child(2)',
  /** The card's Stop button. */
  stop: { ticket: STEERED.number, text: 'Stop' },
  confirm: { role: 'button', name: 'Stop run' },
  inProgress: 'section[aria-label="In Progress"]',
} as const

/**
 * Where things stand in the app's px (the desktop frame, 1280×720), as measured: the confirmation dialog is centred and
 * its button is at the bottom right. With the activity scrolled to its end, the run's line and the box a comment is
 * typed in stand still while the entries above them move up, so one rectangle frames each beat of the thread.
 */
export const DIALOG: Rect = { x: 448, y: 257, width: 384, height: 207 }
export const CONFIRM: Rect = { x: 738, y: 416, width: 78, height: 32 }
export const THREAD = {
  /** The run's line and the box, with the entries above them, while the comment is typed. */
  typing: { x: 150, y: 440, width: 680, height: 190 },
  /** The comment and the run's line, as its step changes to reading it. */
  comment: { x: 150, y: 370, width: 680, height: 180 },
  /** The comment, the agent's answer and the run's line. */
  thread: { x: 150, y: 296, width: 680, height: 330 },
  /** On the phone, with the activity scrolled to its end: the comment and the run's line, the answer comes in between. */
  phone: { x: 17, y: 459, width: 396, height: 147 },
} as const satisfies Record<string, Rect>

/** The stage px at the bottom of the safe area that the camera leaves to the captions and the scene's scrim. */
export const CAMERA_ROOM = { long: space(31), short: space(36) } as const

/** The top of a rectangle, `height` px of it. */
export const topOf = (rect: Rect, height: number): Rect => ({ ...rect, height: Math.min(rect.height, height) })

/** The bottom of a rectangle, `height` px of it. */
export const bottomOf = (rect: Rect, height: number): Rect => {
  const taken = Math.min(rect.height, height)
  return { ...rect, y: rect.y + rect.height - taken, height: taken }
}

/** Changes the ticket, with everything the board counts worked out again. */
function changeTicket(world: DemoWorld, change: (ticket: Ticket) => Ticket): DemoWorld {
  const detail = world.boardDetails![BOARD]
  const ticket = detail.tickets.find((other) => other.id === STEERED.id)
  if (!ticket) throw new Error(`06-steer: no ticket ${STEERED.id}`)
  const tickets = detail.tickets.map((other) => (other === ticket ? change(ticket) : other))
  return withBoard(world, boardDetail({ ...detail, tickets }))
}

/** The steered ticket first in its column, where the board's first screen shows it. */
const first = (world: DemoWorld): DemoWorld => {
  const detail = world.boardDetails![BOARD]
  const ticket = detail.tickets.find((other) => other.id === STEERED.id)!
  const tickets = [ticket, ...detail.tickets.filter((other) => other !== ticket)]
  return withBoard(world, boardDetail({ ...detail, tickets }))
}

/** Adds a comment to the ticket's activity, and to its count. */
function addComment(world: DemoWorld, actor: string, body: string, minutes: number): DemoWorld {
  const entry = commentEntry({ ticketId: STEERED.id, actor, body, createdAt: ago({ minutes }) })
  const changed = changeTicket(world, (ticket) => ({ ...ticket, commentCount: ticket.commentCount + 1 }))
  return {
    ...changed,
    activity: { ...changed.activity, [STEERED.id]: [...(changed.activity?.[STEERED.id] ?? []), entry] },
  }
}

/**
 * The story at `working`, except that #69's run is half way: its last step isn't done yet and its last tick isn't in the
 * activity, so that a comment on it makes sense. With `commented`, Maya's comment is already in (the short cut).
 */
export function openingWorld(commented = false): DemoWorld {
  const world = storyWorld('working')
  const unticked = changeTicket(world, (ticket) => ({
    ...ticket,
    description: ticket.description.replace(/^- \[x\] (Same list under Settings, Storage)$/m, '- [ ] $1'),
    run: ticket.run && { ...ticket.run, ...BEFORE, seenAt: ago({}) },
  }))
  const activity = unticked.activity![STEERED.id]
  const trimmed = {
    ...unticked,
    activity: {
      ...unticked.activity,
      [STEERED.id]: activity.filter((entry) => entry.type !== 'checked' || entry.id !== activity.at(-1)!.id),
    },
  }
  const opened = first(trimmed)
  return commented ? addComment(opened, PERSON, COMMENT, 1.5) : opened
}

/** The run reads the comment: the loop's next step. `seenAt` is always now, or the card would show a stalled run. */
export const reading = () => (world: DemoWorld) =>
  changeTicket(world, (ticket) => ({
    ...ticket,
    run: ticket.run && { ...ticket.run, step: READING, seenAt: ago({}), stopRequested: null },
  }))

/** The agent's answer, and its run back at work. */
export const reply = () => (world: DemoWorld) =>
  changeTicket(addComment(world, AGENT, REPLY, 0), (ticket) => ({
    ...ticket,
    run: ticket.run && { ...ticket.run, ...AFTER, seenAt: ago({}) },
  }))

/** A beat of the run: its heartbeat keeps `seenAt` fresh. */
export const heartbeat = () => (world: DemoWorld) =>
  changeTicket(world, (ticket) => ({ ...ticket, run: ticket.run && { ...ticket.run, seenAt: ago({}) } }))

/** The run has stopped at its next check of the ticket: no run, and the card keeps its agent. */
export const ended = () => (world: DemoWorld) => changeTicket(world, (ticket) => ({ ...ticket, run: null }))

/**
 * The writes the scene makes through the app's own forms: a comment is added to the ticket's activity and answered
 * with its entry, and a stop is asked for, which the run's line shows as "Stopping…".
 */
export const handlers: Handlers = {
  'POST /tickets/:ticketId/comments': ({ body, world, update }) => {
    const { body: text } = body as { body: string }
    const next = addComment(world, PERSON, text, 0)
    update(() => next)
    return { status: 201, json: next.activity![STEERED.id].at(-1) }
  },
  'POST /tickets/:ticketId/stop': ({ world, update }) => {
    const next = changeTicket(world, (ticket) => ({
      ...ticket,
      run: ticket.run && { ...ticket.run, stopRequested: { at: ago({}), by: PERSON } },
    }))
    update(() => next)
    return { status: 200, json: next.boardDetails![BOARD].tickets.find((ticket) => ticket.id === STEERED.id) }
  },
}

/** Gives the browser's other work its turn, as a task: no clock is read and none is waited for. */
const hop = () =>
  new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel()
    port1.onmessage = () => {
      port1.close()
      resolve()
    }
    port2.postMessage(null)
  })

/** The most turns the scene waits for the dialog: far more than the app needs, so that a broken page ends with an error. */
const MAX_TURNS = 5_000_000
/** The turns it gives the dialog to finish what it fetches once its entries are in. */
const SETTLE_TURNS = 200

/** Turns until `done` is true. */
async function until(done: () => boolean, what: string) {
  for (let turn = 0; !done(); turn++) {
    if (turn === MAX_TURNS) throw new Error(`06-steer: ${what}`)
    await hop()
  }
}

/**
 * The ticket's dialog (the route opens it), open on its activity before the scene's first frame, and still. The app loads
 * the dialog by itself a moment after the board (it is a lazy chunk), which the frame's own loading doesn't wait for, so
 * the scene waits for it, and for its `entries` (the opening world's activity, and the run's line after them).
 *
 * The dialog's fade-in (the animations that end, not the spinning ping of a live run) is finished here, before the scene shows: the render holds a CSS animation at the time it first
 * saw it, which is a matter of a frame or two for one that starts as the scene is shown, so the first frames would
 * differ from one render to the next. Then it scrolls the dialog to `scroll` px.
 */
/** The CSS animations and transitions of a document that end by themselves (not a pulse that goes on for ever). */
const endingAnimations = (document: Document | null | undefined) =>
  (document?.getAnimations() ?? []).filter(
    (animation) => animation.playState !== 'finished' && Number.isFinite(animation.effect?.getComputedTiming().endTime),
  )

const appDocument = () => document.querySelector<HTMLIFrameElement>('[data-app-frame="app"] iframe')?.contentDocument

/**
 * Finishes the app's animations and transitions that are on now, so that what they change is at its end. The render holds
 * one at the time it first saw it, which is a matter of the frame the app happened to start it on: a button that goes
 * grey when the world changes would be a little different from one render to the next, on a frame or two.
 */
function finishAnimations() {
  for (const animation of endingAnimations(appDocument())) animation.finish()
}

export function useOpenDialog(app: ReturnType<typeof useFrameHandle>, entries: number, scroll: number) {
  const [ready] = useState(async () => {
    const frameDocument = appDocument
    // The dialog has its entries when the one after them, the run's line, is there.
    const last = `section[aria-labelledby="activity-heading"] > ol > li:nth-child(${entries + 1})`
    await until(() => !!app.rectInFrame(last), 'the ticket dialog did not open')
    const fading = () => endingAnimations(frameDocument())
    await until(() => fading().length > 0, 'the ticket dialog did not fade in')
    for (let turn = 0; turn < SETTLE_TURNS; turn++) await hop()
    finishAnimations()
    app.scrollTo(scroll)
  })
  useLoading(ready)
}

/** How many entries the ticket's activity has in the opening world. */
export const openingEntries = (commented = false) => openingWorld(commented).activity![STEERED.id].length
