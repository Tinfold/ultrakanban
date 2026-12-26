import { useLayoutEffect, useState } from 'react'
import type { Activity, Attachment } from '@shared/domain'
import type { Rect } from '../../frame/camera'
import type { useFrameHandle } from '../../frame/use-frame-handle'
import type { Target } from '../../frame/targets'
import { useLoading } from '../../stage/clock'
import { interpolate } from '../../stage/motion'
import { motion, space } from '../../stage/tokens'
import { withBoard, type DemoWorld } from '../../mock/world'
import { boardDetail } from '../../mock/builders'
import { BOARD, NUMBERS, TICKETS } from '../../story/ids'
import { storyWorld } from '../../story/world'

/*
 * What both cuts of the scene share. The scene follows #70, the sync engine, at `shipped`: merged, its checklist
 * ticked, the plan it posted (size L), three run records (a plan run, one that failed, and the one that opened the
 * pull request) and a handover comment. The story has no screenshot on it: the scene attaches the one the story has
 * (the conflict dialog the engine hands a note to), just before the handover comment.
 */

export const TICKET = { id: TICKETS.syncEngine, number: NUMBERS.syncEngine } as const

/** The route that opens the ticket's dialog on its board. */
export const ROUTE = `/b/${BOARD}?ticket=${TICKET.id}`

/** What the scene finds in the open dialog. The numbers are those of the story's runs. */
export const targets = {
  /** The plan the agent posted: its header line, "posted a plan, size L". */
  plan: { text: 'posted a plan' },
  /** The run that opened the pull request (the last of three), as its line says: time, turns, tokens, cost. */
  run: { text: '54 turns' },
  /** The run that failed, and its line. */
  failedRun: { text: 'failed: exit status 1' },
  activityHeading: { role: 'heading', name: 'Activity' },
  /** The unfolded run's list of tool calls: its heading, "49 tool calls". */
  toolCalls: { text: '49 tool calls' },
  /** The thumbnail of the screenshot in the activity (the Attachments section has one above it, too). */
  screenshot: 'ol img[alt="conflict-dialog.png"]',
  /** The attachment viewer, once the thumbnail is clicked. */
  viewer: { role: 'dialog' },
} as const

/** The story's screenshot of the conflict dialog, attached to the sync engine's ticket a minute before the handover. */
export function openingWorld(): DemoWorld {
  const world = storyWorld('shipped')
  const conflicts = world.attachments![TICKETS.conflicts][0]
  const handover = world.activity![TICKET.id].findLast((entry) => entry.type === 'comment')!
  const at = new Date(Date.parse(handover.createdAt) - 60_000).toISOString()
  const attachment: Attachment = {
    ...conflicts,
    id: `${TICKET.id}-conflict-dialog-png`,
    ticketId: TICKET.id,
    actor: handover.actor,
    createdAt: at,
  }
  const entry: Activity = {
    id: 900_001,
    ticketId: TICKET.id,
    type: 'attachment',
    actor: handover.actor,
    data: { attachmentId: attachment.id, filename: attachment.filename, contentType: attachment.contentType },
    createdAt: at,
  }
  const activity = world.activity![TICKET.id]
  const detail = world.boardDetails![BOARD]
  const tickets = detail.tickets.map((ticket) =>
    ticket.id === TICKET.id ? { ...ticket, attachmentCount: ticket.attachmentCount + 1 } : ticket,
  )
  const withTicket = withBoard(world, boardDetail({ ...detail, tickets }))
  return {
    ...withTicket,
    attachments: { ...world.attachments, [TICKET.id]: [attachment] },
    activity: {
      ...world.activity,
      [TICKET.id]: [
        ...activity.filter((item) => item.createdAt <= at),
        entry,
        ...activity.filter((item) => item.createdAt > at),
      ],
    },
  }
}

/** The ticket's dialog: its rectangle is the reference for the camera's bands and for the scrolls. */
export const dialog: Target = { role: 'dialog' }

/** The first thing in the dialog's scrolling content: where it is tells how far the content has been scrolled. */
const CONTENT: Target = '[role="dialog"] .overflow-y-auto > :first-child'

/** The room the dialog's header takes at the top, and the width of its properties column, in the app's px. */
const HEADER = 40
const SIDEBAR = 270

/**
 * The stage px at the bottom of the safe area that the camera leaves to the captions and the scene's scrim, as in
 * `03-agents-claim`: what a beat is about stays above them.
 */
export const CAMERA_ROOM = { long: space(31), short: space(36) } as const

/**
 * A band of the dialog's main column, the strip of the app the camera frames: `height` px of it from `top` below the
 * header. What a beat is about is scrolled into it, so the camera never has to follow the content.
 */
export const band = (box: Rect, height: number, top = 0, width = box.width - SIDEBAR): Rect => ({
  x: box.x,
  y: box.y + HEADER + top,
  width,
  height,
})

/**
 * The run record's line and what unfolds under it: `width` × `height` px from the line's left, with room above it for
 * the callouts on its numbers.
 */
export const runShot = (line: Rect, width: number, height: number): Rect => ({
  x: line.x - 48,
  y: line.y - 64,
  width,
  height,
})

/**
 * The run record's line as the app writes it, from the story's numbers (11.3 minutes, 54 turns, $1.22). On a phone it
 * wraps after the cost, and its first line is `RUN_LINE_PHONE`.
 */
export const RUN_LINE = 'claude/opus/high Run · 11m · 54 turns · 1.1M tokens · $1.22 · finished · 44 minutes ago'
export const RUN_LINE_PHONE = 'claude/opus/high Run · 11m · 54 turns · 1.1M tokens · $1.22'

/**
 * What the callouts on the run say, the part of its line each points at, and its side: the time and the turns are too
 * close together for two labels above the line, so the turns' goes below it.
 */
export const RUN_NUMBERS = [
  { text: '11 minutes', part: '11m', side: 'top' },
  { text: '54 turns', part: '54 turns', side: 'bottom' },
  { text: '$1.22', part: '$1.22', side: 'top' },
] as const

/**
 * Where a part of the run's line is: the app writes it as one text, so the part's place is worked out from where its
 * characters are in `text`, the first `lines` lines of the element. Close enough for a callout's leader.
 */
export const partOf = (line: Rect, part: string, { text = RUN_LINE, lines = 1 } = {}): Rect => {
  const start = text.indexOf(part)
  const share = line.width / text.length
  return { x: line.x + start * share, y: line.y, width: part.length * share, height: line.height / lines }
}

type Handle = ReturnType<typeof useFrameHandle>

/**
 * Holds the scene at its frame 0 until the ticket's dialog shows its run records. The app loads the dialog's code only
 * when it opens, so the dialog comes some time after the app has loaded: a number of frames that depends on the
 * computer. Waiting for it here makes frame 0 the same in every render. The frame's handle re-renders the scene on
 * every change of the app's page, so this needs no timer.
 */
export function useDialogLoaded(app: Handle) {
  const [loaded] = useState(() => {
    let resolve!: () => void
    const promise = new Promise<void>((onResolve) => (resolve = onResolve))
    return { promise, resolve }
  })
  useLoading(loaded.promise)
  const there = app.rectInFrame(targets.run) !== null
  useLayoutEffect(() => {
    if (there) loaded.resolve()
  }, [there, loaded])
}

/** How the scene scrolls the dialog: where its content was at the top, and the scrolls by their first frame. */
export type Scroll = { top: number | null; moves: Record<number, { from: number; to: number }> }

export const newScroll = (): Scroll => ({ top: null, moves: {} })

/**
 * A smooth scroll of the open dialog that brings the middle of `target` to `y` px below the dialog's header, over
 * `frames` frames from `at`: one step a frame, so it is the clock that scrolls and every render is the same. It starts
 * from where the content really is: a dialog that can't scroll as far as asked stops short.
 */
export function scrollSteps(
  app: Handle,
  scroll: Scroll,
  { at, frames, target, y }: { at: number; frames: number; target: Target; y: number },
) {
  // Kept on `scroll`, not made here: this runs on every render, and the steps of one scroll have to share it.
  const move = (scroll.moves[at] ??= { from: 0, to: 0 })
  return Array.from({ length: frames + 1 }, (_, i) => ({
    at: at + i,
    run: () => {
      if (i === 0) {
        const box = app.rectInFrame(dialog)
        const found = app.rectInFrame(target)
        const content = app.rectInFrame(CONTENT)
        if (!box || !found || !content) throw new Error('04-ticket: nothing to scroll to')
        // The first scroll starts at the top.
        scroll.top ??= content.y
        move.from = scroll.top - content.y
        move.to = Math.max(0, move.from + (found.y + found.height / 2 - (box.y + HEADER + y)))
      }
      app.scrollTo(Math.round(move.from + (move.to - move.from) * interpolate(i, [0, frames], [0, 1], motion.glide)))
    },
  }))
}
