import { useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import { PHONE } from '../../frame/sizes'
import { useCamera, useSafeArea } from '../../frame/use-camera'
import { useFrameHandle } from '../../frame/use-frame-handle'
import { Caption, Ring, SceneShell } from '../../kit'
import { useTimeline } from '../../stage/clock'
import { beats } from '../../stage/motion'
import { motion } from '../../stage/tokens'
import { PERSON } from '../../story/ids'
import { ATTENTION, CAMERA_ROOM, openingWorld, ROUTE, targets } from './shared'

/*
 * The short cut, 2 seconds: the overview in a phone-size frame, on the needs-attention list. A ring steps through its
 * three entries on the beats at 0, 0.5 and 1 s, the camera closing in on the list as it lands at 0.5 s.
 */

const RINGS = [0, beats(1), beats(2)]
const PUNCH_IN = beats(1) - motion.punchIn.frames

/** How close the first shot is: the whole phone, with room around it, before the punch-in onto the list. */
const FIRST_SCALE = 1.7

export default function OverviewShort() {
  const [world] = useState(openingWorld)
  const app = useFrameHandle('app')
  const safe = useSafeArea()
  const above = { ...safe, height: safe.height - CAMERA_ROOM.short }
  const camera = useCamera('app', [
    { at: 0, to: targets.attention, area: above, maxScale: FIRST_SCALE },
    // The list as wide as the safe area allows: its text is 26 px or more.
    { at: PUNCH_IN, to: targets.attention, area: above },
  ])

  useTimeline([{ at: PUNCH_IN, run: () => playSound('whoosh') }])

  return (
    <SceneShell scrim="bottom" caption={<Caption index={0} />}>
      <AppFrame id="app" {...PHONE} world={world} route={ROUTE} actor={PERSON} camera={camera} />
      {ATTENTION.map((entry, i) => {
        const rect = app.rect(targets.entry(entry.id))
        return (
          rect && (
            <Ring key={entry.id} rect={rect} from={RINGS[i]} until={i < RINGS.length - 1 ? RINGS[i + 1] : undefined} />
          )
        )
      })}
    </SceneShell>
  )
}
