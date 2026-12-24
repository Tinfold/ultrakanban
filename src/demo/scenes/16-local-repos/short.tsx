import { useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import { around, type Rect } from '../../frame/camera'
import { PHONE } from '../../frame/sizes'
import { useCamera, useSafeArea } from '../../frame/use-camera'
import { APP_LAG, useFrameHandle } from '../../frame/use-frame-handle'
import { Caption, Cursor, SceneShell, Spotlight, Stamp } from '../../kit'
import { useFrame, useTimeline } from '../../stage/clock'
import { beats } from '../../stage/motion'
import { motion } from '../../stage/tokens'
import { PERSON } from '../../story/ids'
import { CAMERA_ROOM, diffShot, grown, handlers, mergedBar, openingWorld, paths, targets } from './shared'

/*
 * The short cut, 2 seconds: one moment, framed for a phone. The pull request's page at a phone's width, close on its
 * diff, punching in from the first frame; a cut on the beat at 0.5 s to the conversation, where Merge is (the Files changed tab has no button), close
 * on the two buttons; the cursor presses Merge on the beat at 1 s, the camera pulls back to the merged line as it
 * appears, and the stamp lands at 1.5 s. Two frames of the app, one for each tab, both loaded before frame 0, so that
 * the cut is on its beat.
 */

/**
 * A phone as wide as `PHONE` and tall enough for the whole conversation, which is 1050 px high at this width: in the
 * phone's 760 px the page scrolls, and merging makes it jump (the box that says what to merge loses 200 px as it turns
 * into "merged", and the page, scrolled to it, is moved by that).
 */
const TALL_PHONE = { width: PHONE.width, height: 1100 } as const

// The conversation's frame is shown a frame before the cut, over the files': one that has just become visible is painted
// a frame late, and the cut has to land on its own.
const CONVERSATION = beats(1)
const MERGE = beats(2)
const STAMP = beats(3)
/** The app's answer is drawn by the frame after the click; the camera starts as it is, and lands on the stamp's beat. */
const ANSWER = MERGE + motion.land
const PULL_BACK = STAMP - ANSWER
/** The diff opens a little wider and the camera punches in from the first frame, landing before the cut at 0.5 s. */
const FILES_WIDE = 1.8

export default function LocalReposShort() {
  const frame = useFrame()
  const [world] = useState(openingWorld)
  const files = useFrameHandle('files')
  const convo = useFrameHandle('convo')
  const safe = useSafeArea()
  const above = { ...safe, height: safe.height - CAMERA_ROOM.short }
  const lower = { ...above, y: above.y + 120, height: above.height - 120 }

  const buttons = around([convo.rectInFrame(targets.close), convo.rectInFrame(targets.merge)])
  const diff = diffShot(files) ?? targets.diff
  const filesCamera = useCamera('files', [
    { at: 0, to: diff, area: above, maxScale: FILES_WIDE },
    { at: 1, to: diff, area: above },
  ])
  const convoCamera = useCamera('convo', [
    // The two buttons, close.
    { at: 0, to: buttons ? grown(buttons, 12) : targets.merge, area: above },
    // The line that says it is merged, wider.
    // A little lower on the stage, so that the page's end isn't in the picture.
    { at: ANSWER, to: mergedBar(convo) ?? targets.merged, area: lower, frames: PULL_BACK },
  ])

  useTimeline([
    { at: CONVERSATION, run: () => playSound('hit') },
    { at: MERGE - APP_LAG - 1, run: () => setPinned(convo.rect(targets.merge)) },
    { at: MERGE - APP_LAG, run: () => convo.click(targets.merge) },
    { at: ANSWER, run: () => playSound('success') },
  ])

  // The button's place on the stage, as the camera has it on this frame; pinned a frame before the press, as the button
  // is gone from the page once it has been pressed.
  const [pinned, setPinned] = useState<Rect | null>(null)
  const merge = pinned ?? convo.rect(targets.merge)
  const form = convo.rect(targets.form)
  const closeAt = convo.rect(targets.close)
  const buttonsAt = closeAt && merge && around([closeAt, merge])
  const frames = { world, handlers, actor: PERSON, ...TALL_PHONE }
  return (
    <SceneShell scrim="bottom" caption={<Caption index={0} />}>
      <div style={{ position: 'absolute', inset: 0, opacity: frame <= CONVERSATION ? 1 : 0 }}>
        <AppFrame id="files" {...frames} route={paths.files} camera={filesCamera} />
      </div>
      <div style={{ position: 'absolute', inset: 0, opacity: frame >= CONVERSATION - 1 ? 1 : 0 }}>
        <AppFrame id="convo" {...frames} route={paths.conversation} camera={convoCamera} />
      </div>
      {buttonsAt && <Spotlight rect={buttonsAt} from={CONVERSATION} until={ANSWER} />}
      {merge && <Cursor path={[{ at: MERGE, to: merge, click: true }]} until={MERGE + beats(1)} />}
      <Stamp
        text="Merged"
        at={STAMP}
        center={form ? { x: form.x + form.width / 2, y: form.y + form.height / 2 + 24 } : undefined}
      />
    </SceneShell>
  )
}
