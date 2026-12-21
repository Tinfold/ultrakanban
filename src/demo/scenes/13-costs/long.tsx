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
  CAMERA_ROOM,
  CHART_SHOT,
  lifted,
  openingWorld,
  SCROLL,
  scrollSteps,
  targets,
  ticketCost,
  USAGE_ROUTE,
  useScrollOnArrival,
} from './shared'

/*
 * The long cut, 10 seconds: a card's cost on the board and the same ticket's usage in its dialog; then the overview's
 * Usage tab, where the camera goes to the chart of tokens by model, the table of tickets by cost and the Claude usage
 * bars with the reserve's mark. The page is scrolled to each by the scene, a step a frame, and the camera frames what
 * is then in the window.
 */

// 1. 0–3.5 s: wide, the punch-in onto the card lands at 1 s; the cursor presses it at 2.5 s; the dialog's usage row
//    lands at 3 s and rests half a second.
const PUNCH_CARD = beats(2) - motion.punchIn.frames
const CLICK = beats(5)
const PUNCH_USAGE = beats(6) - motion.punchIn.frames
// 2. 3.5–7 s: a cut to the chart, scrolled to as it lands (the page is only there a frame later); the table comes up
//    from 5 s, landing at 5.5 s, and sorts by cost at 6.5 s.
const CUT = beats(7)
/** The pull-back to the table, a little slower than usual: it starts within 5 s of the scene's first move. */
const TABLE_MOVE = motion.pullBack.frames + 3
const TABLE_AT = beats(11) - TABLE_MOVE
const TABLE_LANDS = beats(11)
const SORT = beats(13)
/** Where the callouts go on the chart and on the table: their labels land on a beat's end, and stay for their reading time. */
const BY_MODEL = CUT + 1
const BY_TICKET = TABLE_LANDS - 3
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
// 3. 7–10 s: back up to the bars, closer, landing at 7.5 s.
const BARS = beats(15)
/** The table's header and five rows, in the app's px. */
const TABLE_ROWS = 33 + 5 * 55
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
  const safe = useSafeArea()
  const above = { ...safe, height: safe.height - CAMERA_ROOM.long }
  // Room above the shot for a callout's label.
  const roomy = { ...above, y: above.y + 96, height: above.height - 96 }

  const usage = around([app.rectInFrame(targets.usageLabel), app.rectInFrame(targets.usageValue)])
  const table = app.rectInFrame(targets.table)
  const session = app.rectInFrame(targets.session)
  // The table's and the bars' shots are measured when they start, and aimed at where the page will be when they land.
  // The table's header and its first five rows, with a margin each side.
  const tableShot = table ? { x: table.x - 16, y: table.y, width: table.width + 32, height: TABLE_ROWS } : null
  // The session's and the week's bars with the reserve's selectors under them.
  const barsShot = session ? { x: session.x - 24, y: session.y - 30, width: 720, height: 166 } : null
  // A little wider than the safe area: the table is 1014 px of the frame's 1280, and its text 13 px.
  const stage = { ...roomy, x: safe.x / 2, width: safe.width + safe.x }

  const camera = useCamera('app', [
    { at: 0, to: 'wide' },
    { at: PUNCH_CARD, to: targets.card, area: above, maxScale: 2.6 },
    { at: PUNCH_USAGE, to: usage ?? targets.usageValue, area: above },
    { at: CUT, to: CHART_SHOT, area: roomy, move: 'cut' },
    {
      at: TABLE_AT,
      to: tableShot ? lifted(tableShot, SCROLL.table - SCROLL.chart) : targets.table,
      area: stage,
      frames: TABLE_MOVE,
    },
    { at: PUNCH_BARS, to: barsShot ? lifted(barsShot, -SCROLL.table) : targets.session, area: roomy },
  ])
  const tilt = interpolate(frame, [0, PUNCH_CARD], [1, 0], motion.glide)

  useTimeline([
    { at: PUNCH_CARD, run: () => playSound('whoosh') },
    { at: CLICK - APP_LAG, run: () => app.click(targets.card) },
    { at: PUNCH_USAGE, run: () => playSound('whoosh') },
    { at: CUT - 1, run: () => app.navigate(USAGE_ROUTE) },
    { at: CUT, run: () => playSound('hit') },
    ...scrollSteps(app, TABLE_AT, TABLE_MOVE, SCROLL.chart, SCROLL.table),
    { at: TABLE_AT, run: () => playSound('whoosh') },
    ...scrollSteps(app, PUNCH_BARS, motion.punchIn.frames, SCROLL.table, SCROLL.top),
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
      {frame >= CUT && legendRect && (
        <Callout text="by model" rect={legendRect} side="bottom" from={BY_MODEL} until={shown(BY_MODEL, 'by model')} />
      )}
      {frame >= TABLE_AT && frame < PUNCH_BARS && tableRect && (
        <Callout
          text="by ticket"
          rect={aboveTicketColumn(tableRect, camera.scale)}
          side="top"
          from={BY_TICKET}
          until={shown(BY_TICKET, 'by ticket')}
        />
      )}
      {costHeader && frame >= TABLE_LANDS && frame < PUNCH_BARS && (
        <Cursor path={[{ at: SORT, to: costHeader, click: true }]} until={PUNCH_BARS} />
      )}
      {reserve && frame >= RESERVE && (
        <Callout text="agents stop claiming at your reserve" rect={reserve} side="top" from={RESERVE} />
      )}
    </SceneShell>
  )
}
