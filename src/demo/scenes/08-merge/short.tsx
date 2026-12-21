import { useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import type { Rect } from '../../frame/camera'
import { DESKTOP } from '../../frame/sizes'
import { useCamera, useSafeArea } from '../../frame/use-camera'
import { APP_LAG, useFrameHandle } from '../../frame/use-frame-handle'
import { Caption, Cursor, SceneShell } from '../../kit'
import { useAt, useTimeline } from '../../stage/clock'
import { beats } from '../../stage/motion'
import { motion } from '../../stage/tokens'
import { BOARD, PERSON } from '../../story/ids'
import { MergedCount } from './MergedCount'
import { CAMERA_ROOM, columnsShot, handlers, merged, openingWorld, targets } from './shared'

/*
 * The short cut, 4 seconds: one moment, framed for a phone. The desktop board, close on Review and Done (a phone's
 * board shows one column at a time, and the cards would leave it for a column not on screen). The cursor presses Merge
 * all at 0.5 s, the camera goes in on the dialog's order, confirm at 1.5 s, and from the bar line at 2 s the three cards
 * leave for Done, one a beat.
 */

const MERGE_ALL = beats(1)
/** Once the dialog has opened (it takes four frames), the camera goes in on it, landing on the beat at 1 s. */
const DIALOG = beats(2) - motion.punchIn.frames
const CONFIRM = beats(3)
const PULL_BACK = beats(4) - motion.pullBack.frames
/** The dialog shows the run it started for `settle`, then closes as the pull-back lands. */
const CLOSE = CONFIRM + motion.settle
const MERGES = [beats(4), beats(5), beats(6)]

export default function MergeShort() {
  const [world] = useState(openingWorld)
  const app = useFrameHandle('app')
  const safe = useSafeArea()
  const above = { ...safe, height: safe.height - CAMERA_ROOM.short }
  const [mergeAllAt, setMergeAllAt] = useState<Rect | null>(null)
  const [confirmAt, setConfirmAt] = useState<Rect | null>(null)
  const columns = columnsShot(app)
  // Review and Done as the first shot has them: the pull-back starts while the dialog still covers them.
  const [columnsAt, setColumnsAt] = useState<Rect | null>(null)
  const camera = useCamera('app', [
    // Review and Done, from their tops.
    { at: 0, to: columns, area: above },
    // The plan's order and the button that starts it.
    { at: DIALOG, to: targets.steps, area: above },
    { at: PULL_BACK, to: columnsAt ?? 'wide', area: above },
  ])

  useAt(0, () => {
    setMergeAllAt(app.rect(targets.mergeAll))
    setColumnsAt(columnsShot(app))
  })
  useTimeline([
    { at: MERGE_ALL - APP_LAG, run: () => app.click(targets.mergeAll) },
    { at: DIALOG, run: () => playSound('whoosh') },
    { at: CONFIRM - beats(1), run: () => setConfirmAt(app.rect(targets.confirm)) },
    { at: CONFIRM - APP_LAG, run: () => app.click(targets.confirm) },
    { at: CLOSE, run: () => app.press('Escape') },
    { at: PULL_BACK, run: () => playSound('whoosh') },
    ...MERGES.map((at, i) => ({ at: at - APP_LAG, run: () => app.update(merged(i + 1)) })),
    // The last one with the chime of all three merged, instead of its slide.
    ...MERGES.map((at, i) => ({ at, run: () => playSound(i < 2 ? 'slide-metal' : 'success') })),
  ])

  return (
    <SceneShell
      scrim="bottom"
      caption={
        <>
          <Caption index={0} />
          <MergedCount from={MERGES[1]} frames={beats(1)} overCaption />
        </>
      }
    >
      <AppFrame
        id="app"
        {...DESKTOP}
        world={world}
        handlers={handlers}
        route={`/b/${BOARD}`}
        actor={PERSON}
        camera={camera}
        // The desktop frame shows four of the board's six columns: Review is half past its right edge, Done beyond it.
        scrollTo={targets.review}
      />
      {mergeAllAt && <Cursor path={[{ at: MERGE_ALL, to: mergeAllAt, click: true }]} until={MERGE_ALL + beats(1)} />}
      {confirmAt && <Cursor path={[{ at: CONFIRM, to: confirmAt, click: true }]} until={CLOSE} />}
    </SceneShell>
  )
}
