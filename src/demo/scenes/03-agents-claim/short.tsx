import { useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import { DESKTOP } from '../../frame/sizes'
import { useCamera, useSafeArea } from '../../frame/use-camera'
import { APP_LAG, useFrameHandle } from '../../frame/use-frame-handle'
import { Caption, SceneShell } from '../../kit'
import { useTimeline } from '../../stage/clock'
import { beats } from '../../stage/motion'
import { motion } from '../../stage/tokens'
import { BOARD, PERSON } from '../../story/ids'
import {
  CAMERA_ROOM,
  claim,
  FIRST,
  FIRST_AGENT,
  heartbeat,
  lowerPart,
  openingWorld,
  start,
  targets,
  tick,
} from './shared'
import { StepRing } from './StepRing'

/*
 * The short cut, 4 seconds: one moment, framed for a phone. The desktop board, close on Todo and In Progress, so that
 * the card is seen to change column (the phone's board shows one column at a time); then closer, on its run.
 */

// 0–2 s: the avatar pops on at frame 8, the card lands in In Progress on the beat at 1 s.
const AVATAR = 8
const MOVE = beats(2)
// 2–4 s: the punch-in lands at 2 s with the run; the checklist ticks on the next three beats.
const PUNCH_IN = beats(4) - motion.punchIn.frames
const RUN = beats(4)
const STEPS = [beats(5), beats(6), beats(7)]
/** The run's heartbeats, one a beat: the token count climbs. */
const HEARTBEATS = [RUN, ...STEPS]

export default function AgentsClaimShort() {
  const [world] = useState(openingWorld)
  const app = useFrameHandle('app')
  const safe = useSafeArea()
  const above = { ...safe, height: safe.height - CAMERA_ROOM.short }
  const card = app.rectInFrame(targets.card)
  const camera = useCamera('app', [
    // The card in Todo and the top of In Progress, where it goes: both columns, close.
    { at: 0, to: [targets.card, targets.inProgressHeader], area: above },
    // The card with its run, which comes in as the move lands: it is measured with room for it below.
    { at: PUNCH_IN, to: card ? lowerPart(card) : targets.card, area: above },
  ])

  useTimeline([
    { at: AVATAR - APP_LAG, run: () => app.update(claim(FIRST.id, FIRST_AGENT)) },
    { at: AVATAR, run: () => playSound('pop') },
    { at: MOVE - APP_LAG, run: () => app.update(start(FIRST.id)) },
    { at: MOVE, run: () => playSound('slide-metal') },
    { at: PUNCH_IN, run: () => playSound('whoosh') },
    ...HEARTBEATS.map((at, i) => ({ at: at - APP_LAG, run: () => app.update(heartbeat(FIRST.id, 2 * i)) })),
    ...STEPS.map((at, i) => ({ at: at - APP_LAG, run: () => app.update(tick(FIRST.id, i + 1)) })),
    ...STEPS.map((at) => ({ at, run: () => playSound('tick') })),
  ])

  return (
    <SceneShell scrim="bottom" caption={<Caption index={0} />}>
      <AppFrame id="app" {...DESKTOP} world={world} route={`/b/${BOARD}`} actor={PERSON} camera={camera} />
      {STEPS.map((at, i) => (
        <StepRing key={at} done={i + 1} from={at} until={i < 2 ? STEPS[i + 1] - 2 : undefined} />
      ))}
    </SceneShell>
  )
}
