import { useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import { around } from '../../frame/camera'
import { DESKTOP } from '../../frame/sizes'
import { useCamera } from '../../frame/use-camera'
import { APP_LAG, useFrameHandle } from '../../frame/use-frame-handle'
import { Cursor } from '../../kit'
import { useFrame, useTimeline } from '../../stage/clock'
import { motion } from '../../stage/tokens'
import { PERSON } from '../../story/ids'
import { BeatChip } from './BeatChip'
import { FILES_ROUTE, filesWorld, handlers, inBeat, STARTS, targets, useHeldUntil, useRoom } from './shared'

/*
 * Beat 2, 2–4 s: files. The ticket's dialog is open with a screenshot and a log attached; the camera punches in onto
 * the two, landing on the beat at 2.5 s, and the cursor opens the screenshot on the beat at 3 s.
 */

const START = STARTS.files
const PUNCH_IN = START + 15
const OPEN = START + 30
const PULL_BACK = OPEN + 1
/** Where the attachment's viewer opens in the app's px: centred in the window, 72 rem wide. */
const VIEWER = { x: 64, y: 194, width: 1152, height: 333 }

export function Files() {
  const frame = useFrame()
  const [world] = useState(filesWorld)
  const app = useFrameHandle('files')
  useHeldUntil(app, targets.logFile)
  const room = useRoom()

  const both = around([app.rectInFrame(targets.screenshot), app.rectInFrame(targets.logFile)])
  const camera = useCamera('files', [
    { at: 0, to: 'wide' },
    { at: PUNCH_IN - motion.punchIn.frames, to: both ?? 'wide', area: room, maxScale: 2.4 },
    { at: PULL_BACK, to: VIEWER, area: room },
  ])

  useTimeline([
    { at: START, run: () => playSound('hit') },
    { at: PUNCH_IN - motion.punchIn.frames, run: () => playSound('whoosh') },
    { at: OPEN - APP_LAG, run: () => app.click(targets.screenshot) },
    { at: PULL_BACK, run: () => playSound('whoosh') },
  ])

  const active = inBeat(frame, START)
  const screenshot = app.rect(targets.screenshot)
  return (
    <>
      <div style={{ position: 'absolute', inset: 0, opacity: active ? 1 : 0 }}>
        <AppFrame
          id="files"
          {...DESKTOP}
          world={world}
          handlers={handlers}
          route={FILES_ROUTE}
          actor={PERSON}
          camera={camera}
        />
      </div>
      {active && (
        <>
          <BeatChip text="Files" at={START} sound={false} />
          {screenshot && <Cursor path={[{ at: OPEN, to: screenshot, click: true }]} />}
        </>
      )}
    </>
  )
}
