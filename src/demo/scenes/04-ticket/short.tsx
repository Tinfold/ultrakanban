import { useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import { PHONE } from '../../frame/sizes'
import { useCamera, useSafeArea } from '../../frame/use-camera'
import { useFrameHandle } from '../../frame/use-frame-handle'
import { Callout, Caption, SceneShell } from '../../kit'
import { useAt, useTimeline } from '../../stage/clock'
import { beats } from '../../stage/motion'
import { motion } from '../../stage/tokens'
import { PERSON } from '../../story/ids'
import {
  CAMERA_ROOM,
  openingWorld,
  partOf,
  ROUTE,
  RUN_LINE_PHONE,
  RUN_NUMBERS,
  runShot,
  targets,
  useDialogLoaded,
} from './shared'

/*
 * The short cut, 2 seconds: the ticket on a phone, its run record unfolded, and its time, turns and cost one after the
 * other. The record is scrolled to and opened on frame 0, while the whole phone is still in the picture; the punch-in onto it
 * starts as it has unfolded and lands on the first beat, with the first number.
 */

const PUNCH_IN = beats(1) - motion.punchIn.frames
/**
 * The callouts' labels land at 0.5, 0.75 and 1 s, and stay to the cut: a beat apart, the last one was up for half a
 * second, too short to read.
 */
const NUMBERS_AT = [beats(1), beats(1.5), beats(2)].map((beat) => Math.round(beat) - motion.draw.frames - motion.land)

/*
 * Sounds: 5 whoosh, 15 and 30 pop; the middle callout and the caption are silent: with them, four sounds would fall
 * within a second.
 */

export default function TicketShort() {
  const [world] = useState(openingWorld)
  const app = useFrameHandle('app')
  useDialogLoaded(app)
  const safe = useSafeArea()
  const above = { ...safe, height: safe.height - CAMERA_ROOM.short }
  const line = app.rectInFrame(targets.run)
  const camera = useCamera('app', [
    { at: 0, to: 'wide', area: above },
    { at: PUNCH_IN, to: line ? runShot(line, 400, 330) : targets.run, area: above },
  ])

  useAt(0, () => {
    app.scrollTo(targets.run)
    app.click(targets.run)
  })
  useTimeline([{ at: PUNCH_IN, run: () => playSound('whoosh') }])

  const run = app.rect(targets.run)
  return (
    <SceneShell scrim="bottom" caption={<Caption index={0} sound={false} />}>
      <AppFrame id="app" {...PHONE} world={world} route={ROUTE} actor={PERSON} camera={camera} />
      {run &&
        RUN_NUMBERS.map(({ text, part, side }, i) => (
          <Callout
            key={text}
            text={text}
            rect={partOf(run, part, { text: RUN_LINE_PHONE, lines: 2 })}
            side={side}
            from={NUMBERS_AT[i]}
            sound={i === 1 ? false : 'pop'}
          />
        ))}
    </SceneShell>
  )
}
