import { useLayoutEffect, useRef, useState } from 'react'
import { formatCost } from '@/lib/format'
import type { Rect } from '../../frame/camera'
import type { Target } from '../../frame/targets'
import type { useFrameHandle } from '../../frame/use-frame-handle'
import type { DemoWorld } from '../../mock/world'
import { useLoading } from '../../stage/clock'
import { interpolate } from '../../stage/motion'
import { motion, space } from '../../stage/tokens'
import { NUMBERS, TICKETS } from '../../story/ids'
import { storyWorld } from '../../story/world'

/*
 * What both cuts of the scene share. The story is at `shipped`: seven of the offline plan's nine tickets are merged and
 * their runs have cost something. The long cut follows #69 (the notebooks picker: two runs, $0.71) from its card to its
 * dialog, and then reads the overview's Usage tab; the short cut is the Usage tab alone.
 */

/** The ticket the long cut follows: the first card in Done, with the cost of its two runs on it. */
export const TICKET = { id: TICKETS.pinNotebooks, number: NUMBERS.pinNotebooks } as const

/** The overview's Usage tab, which the app opens on its last 14 days. */
export const USAGE_ROUTE = '/overview/usage'

export const openingWorld = (): DemoWorld => storyWorld('shipped')

/** The cost of the ticket's runs as its card writes it. */
export function ticketCost(world: DemoWorld): string {
  const ticket = Object.values(world.boardDetails ?? {})
    .flatMap((detail) => detail.tickets)
    .find(({ id }) => id === TICKET.id)!
  return formatCost(ticket.usage.costUsd!)
}

/**
 * The cost the Usage tab gives for its 14 days ("$33.93 estimated"): the overview's own total, which is what the page
 * shows, because nothing in the story is billed to an API key. The short cut's counter rolls up to it.
 */
export const totalCost = (world: DemoWorld): number => world.overviews!['14']!.totals.usage.costUsd!

export const targets = {
  /** The ticket's card in Done, and the cost on it. */
  card: { ticket: TICKET.number },
  cost: (cost: string) => ({ ticket: TICKET.number, text: cost }),
  /** The usage row of its dialog's properties: the label, and the tokens, cost and runs. */
  usageLabel: { text: 'Usage' },
  usageValue: '[role="dialog"] p.tabular-nums',
  /** The chart of tokens per day by model (the second of the tab's two): its legend, and the plot under it. */
  plot: 'figure:nth-of-type(2) > div[aria-hidden="true"]',
  legend: 'figure:nth-of-type(2) figcaption ul',
  /** The table of tickets, and its Cost header, which sorts it. */
  table: 'table.w-full',
  costHeader: { role: 'button', name: 'Cost' },
  /** The Claude usage bar of the session and the mark of the reserve on it (the week's is beside it). */
  session: '[role="meter"][aria-label="Current session used"]',
  sessionReserve: '[role="meter"][aria-label="Current session used"] + [title^="Usage reserve"]',
} as const

/**
 * The stage px at the bottom of the safe area that the camera leaves to the captions and the scene's scrim, as in
 * `03-agents-claim`: what a beat is about stays above them.
 */
export const CAMERA_ROOM = { long: space(31), short: space(36) } as const

/**
 * How far the Usage tab is scrolled for each part, in the app's px. The page is 1713 px high in a 672 px window: the
 * bars are at the top, the chart from 607 px, the table from 1116 px. These show the chart's legend and plot, and the
 * table's header and first five rows, under the page's header.
 */
export const SCROLL = { top: 0, chart: 560, table: 1000 } as const

/**
 * The chart's legend and plot with the page scrolled to `SCROLL.chart`, in the frame's px, and the neighbouring chart's
 * edge to their left so that the shot's width doesn't run off the frame's right. A fixed rectangle, because the cut to
 * it is made on the frame the page first appears on, when there is nothing to measure yet (the camera would wait for
 * it and show the board a frame longer). The story's data doesn't change, so neither does the page.
 */
export const CHART_SHOT: Rect = { x: 651, y: 100, width: 588, height: 233 }

/** Both charts of the tab, side by side, at `SCROLL.chart`: where the short cut's first shot is. Fixed, for the same reason. */
export const CHART_ROW: Rect = { x: 240, y: 47, width: 1016, height: 420 }

type Handle = ReturnType<typeof useFrameHandle>

/**
 * Scrolls the page to `scroll` px while the scene loads, and holds it at frame 0 until that is drawn: a scroll from frame
 * 0's `useAt` would only be drawn on frame 1. It waits for `anchor` to be on the page and to have moved up to `maxY` px
 * or less from the top of the frame. The frame's handle re-renders the scene on every change of the app's page, so this
 * needs no timer. The first shot can't measure the page that early (it would be `NOWHERE` on frame 0), so it is given
 * a fixed rectangle, `CHART_ROW`.
 */
export function useScrolledPage(app: Handle, scroll: number, anchor: Target, maxY: number) {
  const [scrolled] = useState(() => {
    let resolve!: () => void
    const promise = new Promise<void>((onResolve) => (resolve = onResolve))
    return { promise, resolve }
  })
  useLoading(scrolled.promise)
  const asked = useRef(false)
  useLayoutEffect(() => {
    if (!asked.current && app.rectInFrame(anchor)) {
      asked.current = true
      app.scrollTo(scroll)
    }
    // The scroll is instant: the page is measured again here, as it now is.
    const rect = app.rectInFrame(anchor)
    if (asked.current && rect && rect.y <= maxY) scrolled.resolve()
  })
}

/**
 * Scrolls the page to `scroll` px on the frame it appears on, so that the cut to it shows it where the shot is: the
 * frame's handle re-renders the scene as the page is drawn, and this runs after that render, before the frame is taken.
 */
export function useScrollOnArrival(app: Handle, anchor: Target, scroll: number) {
  const done = useRef(false)
  useLayoutEffect(() => {
    if (done.current || !app.rectInFrame(anchor)) return
    done.current = true
    app.scrollTo(scroll)
  })
}

/** The scroll's steps: from `at`, one a frame for `frames` frames, from `from` to `to` px, eased as a glide. */
export const scrollSteps = (app: Handle, at: number, frames: number, from: number, to: number) =>
  Array.from({ length: frames + 1 }, (_, i) => ({
    at: at + i,
    run: () => app.scrollTo(Math.round(interpolate(i, [0, frames], [from, to], motion.glide))),
  }))

/** A rectangle of the page as it will be once the page has scrolled `by` px further down (up, for a negative `by`). */
export const lifted = (rect: Rect, by: number): Rect => ({ ...rect, y: rect.y - by })
