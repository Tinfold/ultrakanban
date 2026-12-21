import { useLayoutEffect, useState } from 'react'
import type { Activity, Attachment, Ticket } from '@shared/domain'
import type { Rect } from '../../frame/camera'
import type { Target } from '../../frame/targets'
import { boardDetail } from '../../mock/builders'
import type { Handlers } from '../../mock/router'
import { withBoard, type DemoWorld } from '../../mock/world'
import { useSafeArea } from '../../frame/use-camera'
import { useLoading } from '../../stage/clock'
import { bars } from '../../stage/motion'
import { space } from '../../stage/tokens'
import { BOARD, NUMBERS, TICKETS } from '../../story/ids'
import { columnId, storyWorld } from '../../story/world'

/*
 * What the four beats of the scene share: the worlds they open on, what the bulk move does to the world, the targets
 * and the hooks that settle the app's own animations. Each beat is a bar of the music (2 s) and has an `AppFrame` of
 * its own; only the one whose beat it is is shown, so the cuts between them are hard.
 */

/** A beat's length, and where each one starts, in the scene's frames. */
export const BEAT = bars(1)
export const STARTS = { bulk: 0, files: BEAT, phone: 2 * BEAT, boards: 3 * BEAT } as const

/** The stage px at the bottom of the safe area that the camera leaves to the captions and the scene's scrim. */
export const CAMERA_ROOM = { long: space(31) } as const

/** The three cards the bulk bar moves: the first three of Todo. */
export const SELECTED = [NUMBERS.localStore, NUMBERS.connection, NUMBERS.appShell] as const

const IN_PROGRESS = columnId(BOARD, 'In Progress')

const LOG_NAME = 'offline-e2e.log'

export const targets = {
  /** The bulk bar, which appears at the bottom of the window once selecting is on. */
  bar: '[role="toolbar"][aria-label="Selected tickets"]',
  move: { role: 'button', name: 'Move' },
  inProgressItem: { role: 'menuitem', name: 'In Progress' },
  todo: 'section[aria-label="Todo"]',
  inProgress: 'section[aria-label="In Progress"]',
  card: (number: number) => ({ ticket: number }),
  /** The ticket's open dialog. */
  dialog: '[role="dialog"]',
  screenshot: 'img[alt="offline-badge.png"]',
  logFile: { text: LOG_NAME },
  switcher: { role: 'button', name: 'Switch board' },
  newBoard: { role: 'option', name: 'New board' },
  newBoardDialog: { role: 'dialog', name: 'New board' },
  boardPopover: '[data-slot="popover-content"]',
} as const satisfies Record<string, unknown>

/** The ticket of the files beat: the offline badge, whose screenshot the agent attached, with the run's log beside it. */
export const FILES_TICKET = { id: TICKETS.offlineBadge, number: NUMBERS.offlineBadge } as const
export const FILES_ROUTE = `/b/${BOARD}?ticket=${FILES_TICKET.id}`

/** The story at `planned`: the nine tickets of the plan wait in Todo and the first three are the ones that get moved. */
export const bulkWorld = (): DemoWorld => storyWorld('planned')

/**
 * The story at `shipped`, where #68's screenshot is attached, with the log of its end-to-end run attached a minute
 * after it (the story has one file and no log).
 */
export function filesWorld(): DemoWorld {
  const world = storyWorld('shipped')
  const [screenshot] = world.attachments![FILES_TICKET.id]
  const at = new Date(Date.parse(screenshot.createdAt) + 45_000).toISOString()
  const log: Attachment = {
    id: `${FILES_TICKET.id}-offline-e2e-log`,
    ticketId: FILES_TICKET.id,
    filename: LOG_NAME,
    contentType: 'application/octet-stream',
    size: 18_944,
    actor: screenshot.actor,
    createdAt: at,
    url: `data:text/plain,${encodeURIComponent('offline.spec.ts: 6 passed\n')}`,
  }
  const entry: Activity = {
    id: 900_002,
    ticketId: FILES_TICKET.id,
    type: 'attachment',
    actor: log.actor,
    data: { attachmentId: log.id, filename: log.filename, contentType: log.contentType },
    createdAt: at,
  }
  const activity = world.activity![FILES_TICKET.id]
  const detail = world.boardDetails![BOARD]
  const tickets = detail.tickets.map((ticket) =>
    ticket.id === FILES_TICKET.id ? { ...ticket, attachmentCount: ticket.attachmentCount + 1 } : ticket,
  )
  return {
    ...withBoard(world, boardDetail({ ...detail, tickets })),
    attachments: { ...world.attachments, [FILES_TICKET.id]: [screenshot, log] },
    activity: {
      ...world.activity,
      [FILES_TICKET.id]: [
        ...activity.filter((item) => item.createdAt <= at),
        entry,
        ...activity.filter((item) => item.createdAt > at),
      ],
    },
  }
}

/** The story at `working`, for the phone and for the board switcher: agents at work and tickets waiting on Maya. */
export const workingWorld = (): DemoWorld => storyWorld('working')

/** Moves tickets to the bottom of a column, in the order given, as the server's bulk move does. */
function moveTickets(world: DemoWorld, ids: readonly string[], columnId: string): DemoWorld {
  const detail = world.boardDetails![BOARD]
  const moved = ids.flatMap((id) => detail.tickets.find((ticket) => ticket.id === id) ?? [])
  const rest = detail.tickets.filter((ticket) => !ids.includes(ticket.id))
  return withBoard(
    world,
    boardDetail({ ...detail, tickets: [...rest, ...moved.map((t): Ticket => ({ ...t, columnId }))] }),
  )
}

/** The bulk bar's request: the app has already moved the cards on its own; this makes the world agree. */
export const handlers: Handlers = {
  'POST /boards/:id/tickets/bulk': ({ body, update }) => {
    const { tickets, moveTo } = body as { tickets: string[]; moveTo?: string }
    let moved: Ticket[] = []
    update((world) => {
      const next = moveTo ? moveTickets(world, tickets, moveTo) : world
      moved = next.boardDetails![BOARD].tickets.filter((ticket) => tickets.includes(ticket.id))
      return next
    })
    return { status: 200, json: { tickets: moved } }
  },
}

/** The id of the column the bulk move goes to. */
export const MOVE_TO = IN_PROGRESS

/** A rectangle a shot frames, with room around it. */
export const grow = (rect: Rect, by: number): Rect => ({
  x: rect.x - by,
  y: rect.y - by,
  width: rect.width + 2 * by,
  height: rect.height + 2 * by,
})

type Handle = {
  rectInFrame: (target: Target) => Rect | null
}

/** Holds the scene at its frame 0 until something is in the app (its dialog, its attachments). */
export function useHeldUntil(app: Handle, target: Target) {
  const [hold] = useState(() => {
    let resolve!: () => void
    const promise = new Promise<void>((onResolve) => (resolve = onResolve))
    return { promise, resolve }
  })
  useLoading(hold.promise)
  const there = app.rectInFrame(target) !== null
  useLayoutEffect(() => {
    if (there) hold.resolve()
  }, [there, hold])
}

/** Whether the scene is in a beat: it starts on a bar line and lasts one bar. */
export const inBeat = (frame: number, start: number) => frame >= start && frame < start + BEAT

/** Where the camera puts what a beat is about: under the label and above the captions and their scrim. */
export function useRoom() {
  const safe = useSafeArea()
  return { ...safe, y: safe.y + space(14), height: safe.height - CAMERA_ROOM.long - space(14) }
}
