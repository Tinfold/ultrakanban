import { useState } from 'react'
import { playSound, useSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import { DESKTOP } from '../../frame/sizes'
import { useCamera } from '../../frame/use-camera'
import { APP_LAG, useFrameHandle } from '../../frame/use-frame-handle'
import { Caption, Logo, SceneShell } from '../../kit'
import { useFrame, useTimeline } from '../../stage/clock'
import { beats, interpolate } from '../../stage/motion'
import { motion } from '../../stage/tokens'
import { BOARD, PERSON } from '../../story/ids'
import { Veil } from './Veil'
import { APP_STORAGE, hop, HOPS, hopFrames, openingWorld, SCROLL_TO } from './shared'

/*
 * The short cut, 4 seconds: the board at desktop width, tilted, with tickets hopping from column to column from the
 * first frame, ten in three seconds, and the question over it. The camera closes in on the middle columns at 1.5 s; the
 * logo slams in at 3 s.
 */

const column = (name: string) => `section[aria-label="${name}"]`
/** The board fills the width of the stage (pictures may run under the safe area), above the caption. */
const STAGE = { x: 0, y: 240, width: 1080, height: 1040 }
const LOGO = beats(6) // 3 s
const PUNCH_IN = beats(3) // lands at 1.5 s
const HOP_AT = hopFrames(7, 10)
/** The hops that carry a sound: those on a beat. */
const HOP_SOUNDS = [beats(1), beats(2), beats(3), beats(4), beats(5)]

export default function HookShort() {
  const frame = useFrame()
  const [world] = useState(openingWorld)
  const app = useFrameHandle('app')
  // Targets, not rectangles: the camera waits for the app to have them.
  const camera = useCamera('app', [
    { at: 0, to: [column('Todo'), column('In Progress'), column('Review')], area: STAGE },
    { at: PUNCH_IN - motion.punchIn.frames, to: [column('In Progress'), column('Review')], area: STAGE },
  ])
  const tilt = interpolate(frame, [0, LOGO], [1, 0.4], motion.glide)

  useSound(PUNCH_IN - motion.punchIn.frames, 'whoosh', { gain: 0.8 })
  useTimeline([
    ...HOPS.slice(0, HOP_AT.length).map((each, i) => ({ at: HOP_AT[i] - APP_LAG, run: () => app.update(hop(each)) })),
    ...HOP_SOUNDS.map((at) => ({ at, run: () => playSound('slide-metal') })),
  ])

  return (
    <SceneShell scrim="bottom" caption={<Caption index={0} stagger={1} />}>
      <AppFrame
        id="app"
        {...DESKTOP}
        world={world}
        route={`/b/${BOARD}`}
        actor={PERSON}
        storage={APP_STORAGE}
        scrollTo={SCROLL_TO}
        camera={camera}
        tilt={{ x: 6 * tilt, y: -14 * tilt }}
      />
      <Veil at={LOGO} />
      <Logo at={LOGO} />
    </SceneShell>
  )
}
