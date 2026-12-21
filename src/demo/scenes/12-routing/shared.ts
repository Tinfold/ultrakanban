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
 * at `review`, when most of the plan waits in Review. Tickets there were worked at three kinds of setting: their own
 * (the sync engine, opus at high effort), Jev's pick (the proration fix, sonnet with a confidence of 0.84; the typo in
 * the trash message, haiku at 0.96) or the board's default.
 */

/** The cards the scene shows, and the model and effort each was worked at, as the story routed them. */
export const CARDS = {
  /** In Progress: Jev picked sonnet at medium effort. */
  proration: { number: NUMBERS.proration, model: 'sonnet', effort: 'medium', jev: 'Jev 0.84' },
  /** Review: its own setting, opus at high effort, from the plan. */
  syncEngine: { number: NUMBERS.syncEngine, model: 'opus', effort: 'high', jev: null },
  /** Done: Jev picked haiku at low effort. */
  trashTypo: { number: NUMBERS.trashTypo, model: 'haiku', effort: 'low', jev: 'Jev 0.96' },
  /** Done: Jev picked sonnet at medium effort. */
  connection: { number: NUMBERS.connection, model: 'sonnet', effort: 'medium', jev: 'Jev 0.88' },
  /** Done: Jev picked opus at high effort. */
  offlineQueue: { number: NUMBERS.offlineQueue, model: 'opus', effort: 'high', jev: 'Jev 0.81' },
} as const

/** The ticket whose properties the long cut opens: the tour step, in Todo, at the board's default. */
export const TICKET = { id: TICKETS.tourStep, number: NUMBERS.tourStep } as const

/** The cards on top of Done, in this order: haiku, sonnet and opus, all three at Jev's pick. */
const DONE_ON_TOP = [TICKETS.trashTypo, TICKETS.connection, TICKETS.offlineQueue] as const

/**
 * The story at `review`, with three of the tickets Jev routed on top of Done (the story has them further down, in the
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
 * The share of the Opus cost the overview's runs saved, as the Savings tab works it out for its default range of 14
 * days: the "Share" of the table's "All" row, and the "Saved" figure's "… of the Opus cost".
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
  // The board's settings
  boardActions: { role: 'button', name: 'Board actions' },
  boardSettings: { role: 'menuitem', name: 'Board settings' },
  agentTab: { role: 'tab', name: 'Agent' },
  routeWithJev: { text: 'Route with Jev' },
  /** The settings' last group in the Agent tab: "Route with Jev", its mode and its models. */
  jevSettings: '[role="dialog"] fieldset:last-of-type',
  // The board
  inProgress: section('In Progress'),
  review: section('Review'),
  done: section('Done'),
  card: (number: number) => ({ ticket: number }),
  badge: (number: number, text: string) => ({ ticket: number, text }),
  // The overview
  /** Routing's table on its tab, and the "By routing" table on Savings: the first table of each. */
  table: 'main .overflow-x-auto > table',
  savingsTab: { role: 'tab', name: 'Savings' },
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
