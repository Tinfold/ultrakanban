import { useLayoutEffect, useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import { PHONE } from '../../frame/sizes'
import { useCamera } from '../../frame/use-camera'
import { useFrame, useTimeline } from '../../stage/clock'
import { interpolate } from '../../stage/motion'
import { motion } from '../../stage/tokens'
import { PERSON } from '../../story/ids'
import { BeatChip } from './BeatChip'
import { inBeat, STARTS, workingWorld, useRoom } from './shared'
import { BOARD } from '../../story/ids'

/*
 * Beat 3, 4–6 s: on your phone. The board in a phone-size frame; the camera comes in on its top, landing on the beat at
 * 4.5 s, and the board scrolls sideways from column to column, a column a beat.
 */

const START = STARTS.phone
const PUNCH_IN = START + 15
const SCROLL = [START + 15, START + 48] as const
/** The distance between two columns of the phone's board: a column's width (the window less 3rem) and the gap. */
const COLUMN_PITCH = PHONE.width - 48 + 12
const COLUMNS = 3
/** How much of the phone from its top the camera frames, in the app's px. */
const SHOT_HEIGHT = 340

export function Phone() {
  const frame = useFrame()
  const [world] = useState(workingWorld)
  const room = useRoom()
  const camera = useCamera('phone', [
    { at: 0, to: 'wide', area: room },
    { at: PUNCH_IN - motion.punchIn.frames, to: { x: 0, y: 0, width: PHONE.width, height: SHOT_HEIGHT }, area: room },
  ])

  // The board's scroller, scrolled by the clock a frame at a time; its snapping would pull every step to a column.
  useLayoutEffect(() => {
    const iframe = document.querySelector<HTMLIFrameElement>('[data-app-frame="phone"] iframe')
    const scroller = iframe?.contentDocument?.querySelector<HTMLElement>('.snap-x')
    if (!scroller) return
    scroller.style.scrollSnapType = 'none'
    scroller.scrollTo({
      left: interpolate(frame, SCROLL, [0, COLUMNS * COLUMN_PITCH], motion.glide),
      behavior: 'instant',
    })
  })

  useTimeline([
    { at: START, run: () => playSound('hit') },
    { at: PUNCH_IN - motion.punchIn.frames, run: () => playSound('whoosh') },
  ])

  const active = inBeat(frame, START)
  return (
    <>
      <div style={{ position: 'absolute', inset: 0, opacity: active ? 1 : 0 }}>
        <AppFrame id="phone" {...PHONE} world={world} route={`/b/${BOARD}`} actor={PERSON} camera={camera} />
      </div>
      {active && <BeatChip text="On your phone" at={START} sound={false} />}
    </>
  )
}
