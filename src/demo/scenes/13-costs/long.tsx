import { useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import { around, type Rect } from '../../frame/camera'
import { DESKTOP } from '../../frame/sizes'
import { useCamera, useSafeArea } from '../../frame/use-camera'
import { column } from '../../frame/targets'
import { APP_LAG, useFrameHandle } from '../../frame/use-frame-handle'
import { Callout, Caption, Cursor, SceneShell } from '../../kit'
import { useAt, useFrame, useTimeline } from '../../stage/clock'
import { beats, interpolate, readFrames } from '../../stage/motion'
import { motion } from '../../stage/tokens'
import { BOARD, PERSON } from '../../story/ids'
import {
  BARS_SHOT,
  CAMERA_ROOM,
  CHART_SHOT,
  COSTS_ROUTE,
  openingWorld,
  SCROLL,
  TABLE_SHOT,
  targets,
  ticketCost,
  USAGE_ROUTE,
  USAGE_TOP,
  useScrollOnArrival,
} from './shared'

/*
 * The long cut, 10 seconds: a card's cost on the board and the same ticket's usage in its dialog; then the overview, cut
 * by cut: the chart of tokens by model on its Usage tab, the table of tickets by cost on its Costs tab, and the Claude
 * usage bars with the reserve's mark back on Usage. Each page is scrolled as it appears, under the cut.
 */

// 1. 0–3.5 s: wide, the punch-in onto the card lands at 1 s; the cursor presses it at 2.5 s; the dialog's usage row
//    lands at 3 s and rests half a second.
const PUNCH_CARD = beats(2) - motion.punchIn.frames
const CLICK = beats(5)
const PUNCH_USAGE = beats(6) - motion.punchIn.frames
// 2. 3.5–7 s: a cut to the chart; a cut to the table at 5 s, close at 6 s, sorted by cost at 6.5 s.
const CUT = beats(7)
const TABLE_CUT = beats(10)
const TABLE_LANDS = beats(12)
const TABLE_IN = TABLE_LANDS - motion.glide.frames
const SORT = beats(13)
/** Where the callouts go on the chart and on the table: their labels land on a beat's end, and stay for their reading time. */
const BY_MODEL = CUT + 1
const BY_TICKET = TABLE_CUT + 1
/**
 * What "by ticket" points at: the table's top edge over its ticket titles, a stretch of it in the middle of the table, so
 * that the label stands over the free space of the heading's row (the title is on the left, the toggle on the right).
 */
const aboveTicketColumn = (table: Rect, scale: number): Rect => ({
  x: table.x + 480 * scale,
  y: table.y,
  width: 160 * scale,
  height: 33 * scale,
})
// 3. 7–10 s: a cut back to Usage, closer on its bars, landing at 7.5 s.
const BARS_CUT = beats(14)
const BARS = beats(15)
const PUNCH_BARS = BARS - motion.punchIn.frames
/** The reserve's callout: from the end of the punch-in, so that it is up for its reading time before the cut. */
const RESERVE = BARS - 3

/** A callout's `until`: its label has landed, been up for its reading time, and left. */
const shown = (from: number, text: string) =>
  from + motion.draw.frames + motion.land + readFrames(text) + motion.exit.frames

export default function CostsLong() {
  const frame = useFrame()
  const [world] = useState(openingWorld)
  const app = useFrameHandle('app')
  useScrollOnArrival(app, targets.legend, SCROLL.chart)
  useScrollOnArrival(app, targets.table, SCROLL.table)
  const safe = useSafeArea()
  const above = { ...safe, height: safe.height - CAMERA_ROOM.long }
  // Room above the shot for a callout's label.
  const roomy = { ...above, y: above.y + 96, height: above.height - 96 }

  const usage = around([app.rectInFrame(targets.usageLabel), app.rectInFrame(targets.usageValue)])
  // A little wider than the safe area: the table is 1014 px of the frame's 1280, and its text 13 px.
  const stage = { ...roomy, x: safe.x / 2, width: safe.width + safe.x }

  const camera = useCamera('app', [
    { at: 0, to: 'wide' },
    { at: PUNCH_CARD, to: targets.card, area: above, maxScale: 2.6 },
    { at: PUNCH_USAGE, to: usage ?? targets.usageValue, area: above },
    { at: CUT, to: CHART_SHOT, area: roomy, move: 'cut' },
    { at: TABLE_CUT, to: TABLE_SHOT, area: stage, move: 'cut', padding: 40 },
    { at: TABLE_IN, to: TABLE_SHOT, area: stage, move: 'glide' },
    { at: BARS_CUT, to: USAGE_TOP, area: roomy, move: 'cut' },
    { at: PUNCH_BARS, to: BARS_SHOT, area: roomy },
  ])
  const tilt = interpolate(frame, [0, PUNCH_CARD], [1, 0], motion.glide)

  useTimeline([
    { at: PUNCH_CARD, run: () => playSound('whoosh') },
    { at: CLICK - APP_LAG, run: () => app.click(targets.card) },
    { at: PUNCH_USAGE, run: () => playSound('whoosh') },
    { at: CUT - 1, run: () => app.navigate(USAGE_ROUTE) },
    { at: CUT, run: () => playSound('hit') },
    { at: TABLE_CUT - 1, run: () => app.navigate(COSTS_ROUTE) },
    { at: TABLE_CUT, run: () => playSound('hit') },
    { at: BARS_CUT - 1, run: () => app.navigate(USAGE_ROUTE) },
    { at: BARS_CUT, run: () => playSound('hit') },
    { at: PUNCH_BARS, run: () => playSound('whoosh') },
  ])
  useAt(SORT - APP_LAG, () => app.click(targets.costHeader))

  const cost = ticketCost(world)
  const costRect = app.rect(targets.cost(cost))
  const cardRect = app.rect(targets.card)
  const legendRect = app.rect(targets.legend)
  const tableRect = app.rect(targets.table)
  const costHeader = app.rect(targets.costHeader)
  const reserve = app.rect(targets.sessionReserve)
  return (
    <SceneShell
      scrim="bottom"
      caption={
        <>
          <Caption index={0} until={CUT - 4} />
          <Caption index={1} from={CUT} />
        </>
      }
    >
      <AppFrame
        id="app"
        {...DESKTOP}
        world={world}
        route={`/b/${BOARD}`}
        actor={PERSON}
        camera={camera}
        tilt={{ x: 6 * tilt, y: -12 * tilt }}
        scrollTo={column('Review')}
      />
      {costRect && (
        <Callout text="cost per ticket" rect={costRect} side="right" from={PUNCH_CARD + 1} until={CLICK + 1} />
      )}
      {cardRect && <Cursor path={[{ at: CLICK, to: cardRect, click: true }]} until={PUNCH_USAGE} />}
      {frame >= CUT && frame < TABLE_CUT && legendRect && (
        <Callout text="by model" rect={legendRect} side="bottom" from={BY_MODEL} until={shown(BY_MODEL, 'by model')} />
      )}
      {frame >= TABLE_CUT && frame < BARS_CUT && tableRect && (
        <Callout
          text="by ticket"
          rect={aboveTicketColumn(tableRect, camera.scale)}
          side="top"
          from={BY_TICKET}
          until={shown(BY_TICKET, 'by ticket')}
        />
      )}
      {costHeader && frame >= TABLE_CUT && frame < BARS_CUT && (
        <Cursor path={[{ at: SORT, to: costHeader, click: true }]} until={BARS_CUT} />
      )}
      {reserve && frame >= RESERVE && (
        <Callout text="agents stop claiming at your reserve" rect={reserve} side="top" from={RESERVE} />
      )}
    </SceneShell>
  )
}
