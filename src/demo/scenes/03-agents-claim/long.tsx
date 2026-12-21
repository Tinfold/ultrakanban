import { useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import { DESKTOP } from '../../frame/sizes'
import { around } from '../../frame/camera'
import { useCamera, useSafeArea } from '../../frame/use-camera'
import { APP_LAG, useFrameHandle } from '../../frame/use-frame-handle'
import { Callout, Caption, SceneShell } from '../../kit'
import { useFrame, useTimeline } from '../../stage/clock'
import { beats, interpolate } from '../../stage/motion'
import { motion } from '../../stage/tokens'
import { BOARD, PERSON } from '../../story/ids'
import {
  CAMERA_ROOM,
  claim,
  claimAndRun,
  estimate,
  FIRST,
  FIRST_AGENT,
  heartbeat,
  lowerPart,
  openingWorld,
  OTHER_RUNS,
  OTHERS,
  start,
  targets,
  tick,
  topOf,
} from './shared'
import { StepRing } from './StepRing'

/*
 * The long cut, 14 seconds: an agent takes a ticket by itself, the camera follows its run on the card, the checklist
 * ticks, and two more agents take theirs. Every change is a world update, as the server's would be.
 */

// 1. 0–3 s, wide and turned: the avatar pops on, the card goes to In Progress on the bar line at 2 s.
const AVATAR = beats(2)
const MOVE = beats(4)
// 2. 3–7 s: the punch-in onto the card, landing on the beat at 3 s; the plan's size, then the run.
const PUNCH_IN = beats(6) - motion.punchIn.frames
const SIZE = beats(7)
const RUN = beats(8)
// 3. 7–11 s: closer, on the checklist; a step a second from 7 s.
const CHECKLIST = beats(14)
const CLOSER = CHECKLIST - motion.punchIn.frames
const STEPS = [0, 1, 2, 3].map((i) => CHECKLIST + beats(2 * i))
// 4. 11–14 s: the pull-back, landing at 11.5 s, and two more claims on the beats at 12 and 12.5 s.
const PULL_BACK = beats(22)
const PULLED_BACK = beats(23)
const CLAIMS = [beats(24), beats(25)]

/** How much of Todo and In Progress the pull-back shows at most, from their tops in the app's px: three running cards. */
const COLUMN_TOP = 680

/** The run's heartbeats: one a beat, from its start to the pull-back. */
const HEARTBEATS = Array.from({ length: (PULL_BACK - RUN) / beats(1) }, (_, i) => RUN + beats(i))

export default function AgentsClaimLong() {
  const frame = useFrame()
  const [world] = useState(openingWorld)
  const app = useFrameHandle('app')
  const safe = useSafeArea()
  // Where the camera puts what a beat is about: above the captions and their scrim.
  const above = { ...safe, height: safe.height - CAMERA_ROOM.long }
  const card = app.rectInFrame(targets.card)
  const columns = around([app.rectInFrame(targets.todo), app.rectInFrame(targets.inProgress)])
  const camera = useCamera('app', [
    // The board fades into the scrim at the bottom.
    { at: 0, to: 'wide' },
    { at: PUNCH_IN, to: targets.card, area: above, maxScale: 2.4 },
    // The lower part of the card: its badges and checklist count, and the run.
    { at: CLOSER, to: card ? lowerPart(card) : targets.card, area: above },
    // Todo and In Progress, down to the third running card. The captions are done and the scrim goes as the camera
    // pulls back, so it has the whole safe area.
    { at: PULL_BACK, to: columns ? topOf(columns, COLUMN_TOP) : 'wide', frames: PULLED_BACK - PULL_BACK },
  ])
  // Turned at first; flat once the agent has taken the ticket, before the card moves and the callout points at it.
  const tilt = interpolate(frame, [AVATAR - beats(0.5), MOVE - 3], [1, 0], motion.glide)

  useTimeline([
    { at: AVATAR - APP_LAG, run: () => app.update(claim(FIRST.id, FIRST_AGENT)) },
    { at: AVATAR, run: () => playSound('pop') },
    { at: MOVE - APP_LAG, run: () => app.update(start(FIRST.id)) },
    { at: MOVE, run: () => playSound('slide-metal') },
    { at: PUNCH_IN, run: () => playSound('whoosh') },
    { at: SIZE - APP_LAG, run: () => app.update(estimate(FIRST.id, 'M')) },
    { at: SIZE, run: () => playSound('pop', { gain: 0.6 }) },
    ...HEARTBEATS.map((at, i) => ({ at: at - APP_LAG, run: () => app.update(heartbeat(FIRST.id, i)) })),
    { at: CLOSER, run: () => playSound('whoosh') },
    ...STEPS.map((at, i) => ({ at: at - APP_LAG, run: () => app.update(tick(FIRST.id, i + 1)) })),
    ...STEPS.map((at) => ({ at, run: () => playSound('tick') })),
    { at: PULL_BACK, run: () => playSound('whoosh') },
    ...OTHERS.map(({ id, agent }, i) => ({
      at: CLAIMS[i] - APP_LAG,
      run: () => app.update(claimAndRun(id, agent, OTHER_RUNS[i])),
    })),
    ...CLAIMS.map((at) => ({ at, run: () => playSound('slide-metal') })),
  ])

  const cardRect = app.rect(targets.card)
  const column = app.rect(targets.inProgress)
  // The top of In Progress, where the three running cards are: the same rectangle while they come in.
  const working = column && topOf(column, COLUMN_TOP * camera.scale)
  return (
    <SceneShell
      scrim="bottom"
      scrimUntil={PULLED_BACK}
      caption={
        <>
          <Caption index={0} until={PUNCH_IN + motion.punchIn.frames + beats(1)} />
          <Caption index={1} from={SIZE + beats(1)} until={PULL_BACK} />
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
      />
      {cardRect && (
        <>
          <Callout text={`claimed by ${FIRST_AGENT}`} rect={cardRect} side="top" from={MOVE} until={SIZE + 9} />
          <Callout text="what it is doing right now" rect={cardRect} side="right" from={RUN} until={CLOSER - 2} />
        </>
      )}
      {STEPS.map((at, i) => (
        <StepRing key={at} done={i + 1} from={at} until={i < 3 ? STEPS[i + 1] - 2 : PULL_BACK} />
      ))}
      {working && <Callout text="many agents, one board" rect={working} side="right" from={CLAIMS[0]} />}
    </SceneShell>
  )
}
