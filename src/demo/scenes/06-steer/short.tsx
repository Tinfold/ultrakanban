import { useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import { PHONE } from '../../frame/sizes'
import { useCamera, useSafeArea } from '../../frame/use-camera'
import { APP_LAG, useFrameHandle } from '../../frame/use-frame-handle'
import { Caption, Ring, SceneShell } from '../../kit'
import { useTimeline } from '../../stage/clock'
import { beats } from '../../stage/motion'
import { motion } from '../../stage/tokens'
import { BOARD, PERSON } from '../../story/ids'
import {
  CAMERA_ROOM,
  handlers,
  openingWorld,
  reading,
  reply,
  STEERED,
  targets,
  THREAD,
  openingEntries,
  useOpenDialog,
} from './shared'

/*
 * The short cut, 2 seconds: one moment, framed for a phone. Maya's comment is in already; the run's step turns to
 * "Reading your comment" on the beat at 0.5 s and the agent's answer pops into the activity on the beat at 1 s. The
 * phone's ticket is a full screen, so the close shot needs no tilt and no scroll: the answer pushes the run's line down.
 */

/** How far the dialog scrolls to show the end of its activity on the phone, in the app's px. */
const DIALOG_END = 925
const READING = beats(1)
const REPLY = beats(2)
const TO_THREAD = READING - motion.punchIn.frames

export default function SteerShort() {
  const [world] = useState(() => openingWorld(true))
  const app = useFrameHandle('app')
  useOpenDialog(app, openingEntries(true), DIALOG_END)
  const safe = useSafeArea()
  const above = { ...safe, height: safe.height - CAMERA_ROOM.short }
  const camera = useCamera('app', [
    { at: 0, to: 'wide' },
    { at: TO_THREAD, to: THREAD.phone, area: above },
  ])

  useTimeline([
    { at: TO_THREAD, run: () => playSound('whoosh') },
    // Not `APP_LAG` early: the camera's move lands on this beat, and an update made on its last but one frame shows
    // differently on it from one render to the next. The step turns on the frame after the beat.
    { at: READING, run: () => app.update(reading()) },
    { at: REPLY - APP_LAG, run: () => app.update(reply()) },
    { at: REPLY, run: () => playSound('pop', { gain: 0.6 }) },
  ])

  const run = app.rect(targets.liveRun)
  const answer = app.rect(targets.answer)
  return (
    <SceneShell scrim="bottom" caption={<Caption index={0} />}>
      <AppFrame
        id="app"
        {...PHONE}
        world={world}
        handlers={handlers}
        route={`/b/${BOARD}?ticket=${STEERED.id}`}
        actor={PERSON}
        camera={camera}
      />
      {run && <Ring rect={run} from={READING + 2} until={REPLY - 2} corner={8} />}
      {answer && <Ring rect={answer} from={REPLY + 3} corner={8} />}
    </SceneShell>
  )
}
