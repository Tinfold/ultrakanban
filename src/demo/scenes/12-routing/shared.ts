import { useLayoutEffect, useState } from 'react'
import type { Ticket } from '@shared/domain'
import { dailyActivity, savedShare, savings } from '@/lib/overview'
import type { Rect } from '../../frame/camera'
import type { Target } from '../../frame/targets'
import type { useFrameHandle } from '../../frame/use-frame-handle'
import { ago, boardDetail } from '../../mock/builders'
import { withBoard, type DemoWorld } from '../../mock/world'
import { useLoading } from '../../stage/clock'
import { space } from '../../stage/tokens'
import { BOARD, NUMBERS, TICKETS } from '../../story/ids'
import { columnId, storyWorld } from '../../story/world'

/*
 * What both cuts of the scene share: the world, the targets and the number of the stamp. The scene opens on the story
 * at `review`, when most of the plan waits in Review. Tickets there were worked at different settings: the sync engine on
 * opus at high effort, the proration fix on sonnet, the typo in the trash message on haiku.
 */

/** The cards the scene shows, and the model and effort each was worked at, as the story has them. */
export const CARDS = {
  /** In Progress: sonnet at medium effort. */
  proration: { number: NUMBERS.proration, model: 'sonnet', effort: 'medium' },
  /** Review: its own setting, opus at high effort, from the plan. */
  syncEngine: { number: NUMBERS.syncEngine, model: 'opus', effort: 'high' },
  /** Done: haiku at low effort. */
  trashTypo: { number: NUMBERS.trashTypo, model: 'haiku', effort: 'low' },
  /** Done: sonnet at medium effort. */
  connection: { number: NUMBERS.connection, model: 'sonnet', effort: 'medium' },
  /** Done: opus at high effort. */
  offlineQueue: { number: NUMBERS.offlineQueue, model: 'opus', effort: 'high' },
} as const

/** The ticket whose properties the long cut opens: the tour step, in Todo, at the board's default. */
export const TICKET = { id: TICKETS.tourStep, number: NUMBERS.tourStep } as const

/** The cards on top of Done, in this order: haiku, sonnet and opus. */
const DONE_ON_TOP = [TICKETS.trashTypo, TICKETS.connection, TICKETS.offlineQueue] as const

/**
 * The story at `review`, with three finished tickets on top of Done (the story has them further down, in the
 * order they were merged), so that a close shot of the column has a haiku, a sonnet and an opus card one under the
 * other. Nothing else changes.
 */
export function openingWorld(): DemoWorld {
  const world = storyWorld('review')
  const detail = world.boardDetails![BOARD]
  const done = columnId(BOARD, 'Done')
  const top = DONE_ON_TOP.map((id) => detail.tickets.find((ticket) => ticket.id === id)!)
  const rest = detail.tickets.filter((ticket) => !top.includes(ticket))
  const first = rest.findIndex((ticket) => ticket.columnId === done)
  const tickets: Ticket[] = [...rest.slice(0, first), ...top, ...rest.slice(first)]
  return withBoard(world, boardDetail({ ...detail, tickets }))
}

/**
 * The share of the Opus cost the overview's runs saved, as the Costs tab works it out for its default range of 14
 * days: its "Saved" number's "… of the Opus cost".
 */
export function savedPercent(world: DemoWorld): string {
  const overview = world.overviews?.[14]
  if (!overview) throw new Error('12-routing: the story has no overview of 14 days')
  return savedShare(savings(overview.usage, dailyActivity(overview, Date.parse(ago({})))).total)
}

const section = (column: string) => `section[aria-label="${column}"]`

export const targets = {
  // The ticket's properties
  effort: { role: 'button', name: 'Board default (high)' },
  model: { role: 'button', name: 'Board default (opus)' },
  menu: { role: 'menu' },
  suggestion: { text: 'Suggested:' },
  // The board
  inProgress: section('In Progress'),
  review: section('Review'),
  done: section('Done'),
  card: (number: number) => ({ ticket: number }),
  // The overview's Costs tab: the table of models and efforts, and the chart of what was spent and saved
  table: 'main .overflow-x-auto > table',
  savings: 'main figure',
} as const satisfies Record<string, Target | ((...args: never[]) => Target)>

/** The stage px at the bottom of the safe area that the camera leaves to the captions and the scene's scrim. */
export const CAMERA_ROOM = { long: space(31), short: space(36) } as const

/** The top of a rectangle, `height` px of it. */
export const topOf = (rect: Rect, height: number): Rect => ({ ...rect, height: Math.min(rect.height, height) })

type Handle = ReturnType<typeof useFrameHandle>

/** A promise the scene's loading waits for, with the function that settles it. */
function useHold() {
  const [hold] = useState(() => {
    let resolve!: () => void
    const promise = new Promise<void>((onResolve) => (resolve = onResolve))
    return { promise, resolve }
  })
  useLoading(hold.promise)
  return hold
}

/**
 * Holds the scene at its frame 0 until the app shows `target`. The ticket's dialog is loaded only when it opens, some
 * time after the app has started; waiting for it makes frame 0 the same in every render. The frame's handle re-renders
 * the scene on every change of the app's page, so this needs no timer.
 */
export function useHeldUntil(app: Handle, target: Target) {
  const hold = useHold()
  const there = app.rectInFrame(target) !== null
  useLayoutEffect(() => {
    if (there) hold.resolve()
  }, [there, hold])
}
