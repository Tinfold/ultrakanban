import { useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import { DESKTOP } from '../../frame/sizes'
import { useCamera, useSafeArea } from '../../frame/use-camera'
import { useFrameHandle } from '../../frame/use-frame-handle'
import { Caption, SceneShell } from '../../kit'
import { useTimeline } from '../../stage/clock'
import { beats } from '../../stage/motion'
import { motion } from '../../stage/tokens'
import { PERSON } from '../../story/ids'
import { CostCount } from './CostCount'
import {
  CAMERA_ROOM,
  CHART_ROW,
  openingWorld,
  SCROLL,
  targets,
  totalCost,
  USAGE_ROUTE,
  useScrolledPage,
} from './shared'

/*
 * The short cut, 2 seconds: one moment, framed for a phone. The Usage tab's chart of tokens per day by model, its stacks
 * in the colours of the models; the camera goes in on the recent days as the cost of those 14 days rolls up under it,
 * to the dollar and cent the tab gives, landing on the beat at 1 s. The desktop page, close: the phone's layout puts the
 * charts one under the other, and this chart is the picture.
 */

/** The punch-in lands on the beat at 1 s, with the count. */
const LANDS = beats(2)
const PUNCH_IN = LANDS - motion.punchIn.frames
const COUNT_FROM = beats(1) - 3
const COUNT_FRAMES = LANDS - COUNT_FROM
/** The room around the plot in the shot: its axes' labels stand in it. */
const MARGIN = 8

export default function CostsShort() {
  const [world] = useState(openingWorld)
  const app = useFrameHandle('app')
  useScrolledPage(app, SCROLL.chart, targets.legend, 340)
  const safe = useSafeArea()
  const above = { ...safe, height: safe.height - CAMERA_ROOM.short }
  const plot = app.rectInFrame(targets.plot)
  const camera = useCamera('app', [
    // The tab's two charts side by side: where the cost is.
    { at: 0, to: CHART_ROW, area: above },
    // This chart's plot, close: its axes and the stacks of the last two weeks.
    {
      at: PUNCH_IN,
      to: plot ? { x: plot.x, y: plot.y - MARGIN, width: plot.width, height: plot.height + 2 * MARGIN } : targets.plot,
      area: above,
    },
  ])

  useTimeline([
    { at: PUNCH_IN, run: () => playSound('whoosh') },
    { at: LANDS, run: () => playSound('tick') },
  ])

  return (
    <SceneShell
      scrim="bottom"
      caption={
        <>
          <Caption index={0} />
          <CostCount value={totalCost(world)} from={COUNT_FROM} frames={COUNT_FRAMES} />
        </>
      }
    >
      <AppFrame id="app" {...DESKTOP} world={world} route={USAGE_ROUTE} actor={PERSON} camera={camera} />
    </SceneShell>
  )
}
