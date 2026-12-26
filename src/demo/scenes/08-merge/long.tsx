import { useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import type { Rect } from '../../frame/camera'
import { DESKTOP } from '../../frame/sizes'
import { useCamera, useSafeArea } from '../../frame/use-camera'
import { APP_LAG, useFrameHandle } from '../../frame/use-frame-handle'
import { Callout, Caption, Cursor, SceneShell } from '../../kit'
import { useTimeline } from '../../stage/clock'
import { beats } from '../../stage/motion'
import { motion } from '../../stage/tokens'
import { BOARD, PERSON } from '../../story/ids'
import { MergedCount } from './MergedCount'
import {
  CAMERA_ROOM,
  columnsShot,
  CONFLICTING,
  fixRun,
  handlers,
  merged,
  openingWorld,
  REVIEW,
  targets,
} from './shared'

/*
 * The long cut, 10 seconds: the Review column with its four pull requests and what auto-merge waits for, the cursor
 * presses Merge all, the dialog shows the plan's order, the cursor confirms, and the three cards leave for Done one a
 * beat. The one with conflicts stays: the cursor presses Fix, and the agent's run starts on it.
 */

// 1. 0–3 s: the board, then closer on Review, landing on the beat at 1 s; callouts on two of its auto-merge hints.
const PUNCH_IN = beats(2) - motion.punchIn.frames
// 2. 3–6.5 s: Merge all at 3 s; the camera goes to the dialog once it has opened, landing at 3.5 s; confirm at 4.5 s;
// the dialog closes at 5 s and the camera pulls back to Review and Done, landing at 5.5 s; a merge a beat from there.
const MERGE_ALL = beats(6)
const DIALOG = MERGE_ALL + 5
const CONFIRM = beats(9)
const CLOSE = beats(10)
const MERGES = [beats(11), beats(12), beats(13)]
// 3. 6.5–10 s: closer, on the one that stays; Fix on the bar line at 8 s, its run on the beat at 8.5 s.
const CLOSER = beats(14) - motion.punchIn.frames
const FIX = beats(16)
const RUN = beats(17)

/**
 * The captions, one after the other, each for its reading time and its arrival and exit: the first comes once the
 * first callout has gone, and the second has gone before the last callout comes.
 */
const CAPTIONS = [70, 137, 213]
/** The callouts of the first part, in frames: each up for its reading time, gone before Merge all opens the dialog. */
const STACKED = { from: 0, until: 84 }
const CHECKS = { from: 15, until: 70 }

/** How many app px a card grows by when its run line comes in. */
const RUN_LINE = 40

export default function MergeLong() {
  const [world] = useState(openingWorld)
  const app = useFrameHandle('app')
  const safe = useSafeArea()
  const above = { ...safe, height: safe.height - CAMERA_ROOM.long }
  // Where the buttons stand while the cursor goes to them, measured once the camera has landed.
  const [mergeAllAt, setMergeAllAt] = useState<Rect | null>(null)
  const [confirmAt, setConfirmAt] = useState<Rect | null>(null)
  const [fixAt, setFixAt] = useState<Rect | null>(null)
  const review = app.rectInFrame(targets.review)
  const columns = columnsShot(app)
  const last = app.rectInFrame(targets.card(CONFLICTING.number))
  const camera = useCamera('app', [
    // The whole frame, scrolled to Review.
    { at: 0, to: 'wide', area: above },
    // Review's header and its first three cards, down to the one that waits for its checks.
    { at: PUNCH_IN, to: [targets.reviewHeader, targets.card(REVIEW.checks)], area: above },
    // The plan, and the button that starts it.
    { at: DIALOG, to: [targets.steps, targets.confirm], area: above },
    // Review and Done, from their tops: the cards are seen to go.
    {
      at: CLOSE,
      to: columns ?? 'wide',
      frames: MERGES[0] - CLOSE,
    },
    // The header with its Fix button and the card that stayed, with room for its run line.
    {
      at: CLOSER,
      to: last && review ? { ...review, height: last.y + last.height + RUN_LINE - review.y } : targets.review,
      area: above,
    },
  ])

  useTimeline([
    { at: PUNCH_IN, run: () => playSound('whoosh') },
    { at: MERGE_ALL - beats(1), run: () => setMergeAllAt(app.rect(targets.mergeAll)) },
    { at: MERGE_ALL - APP_LAG, run: () => app.click(targets.mergeAll) },
    { at: DIALOG, run: () => playSound('whoosh') },
    { at: CONFIRM - beats(1), run: () => setConfirmAt(app.rect(targets.confirm)) },
    { at: CONFIRM - APP_LAG, run: () => app.click(targets.confirm) },
    { at: CLOSE - APP_LAG, run: () => app.press('Escape') },
    { at: CLOSE, run: () => playSound('whoosh') },
    ...MERGES.map((at, i) => ({ at: at - APP_LAG, run: () => app.update(merged(i + 1)) })),
    // The last one with the chime of all three merged, instead of its slide.
    ...MERGES.map((at, i) => ({ at, run: () => playSound(i < 2 ? 'slide-metal' : 'success') })),
    { at: CLOSER, run: () => playSound('whoosh') },
    { at: FIX - beats(1), run: () => setFixAt(app.rect(targets.fix)) },
    { at: FIX - APP_LAG, run: () => app.click(targets.fix) },
    { at: RUN - APP_LAG, run: () => app.update(fixRun) },
    { at: RUN, run: () => playSound('pop') },
  ])

  const stacked = app.rect(targets.hint(REVIEW.stacked, `Waits for #${REVIEW.base} to merge first`))
  const checks = app.rect(targets.hint(REVIEW.checks, 'Waiting for checks'))
  const conflicts = app.rect(targets.hint(CONFLICTING.number, 'Merge conflicts'))
  return (
    <SceneShell
      scrim="bottom"
      caption={
        <>
          <Caption index={0} from={CAPTIONS[0]} until={CAPTIONS[1]} />
          <Caption index={1} from={CAPTIONS[1]} until={CAPTIONS[2]} />
          <MergedCount from={CAPTIONS[2]} />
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
      {stacked && (
        <Callout text={`waits for #${REVIEW.base} to merge first`} rect={stacked} side="right" {...STACKED} />
      )}
      {checks && <Callout text="waiting for checks" rect={checks} side="right" {...CHECKS} />}
      {mergeAllAt && <Cursor path={[{ at: MERGE_ALL, to: mergeAllAt, click: true }]} until={MERGE_ALL + beats(1)} />}
      {confirmAt && <Cursor path={[{ at: CONFIRM, to: confirmAt, click: true }]} until={CLOSE} />}
      {fixAt && <Cursor path={[{ at: FIX, to: fixAt, click: true }]} until={RUN + beats(1)} />}
      {/* Beside its auto-merge hint, which stays where it is when the run line comes in under it. */}
      {conflicts && (
        <Callout text="or let auto-merge do all of this" rect={conflicts} side="right" from={CAPTIONS[2]} />
      )}
    </SceneShell>
  )
}
