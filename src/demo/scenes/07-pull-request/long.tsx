import { useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import { around, type Rect } from '../../frame/camera'
import { DESKTOP } from '../../frame/sizes'
import { useCamera, useSafeArea } from '../../frame/use-camera'
import { APP_LAG, useFrameHandle } from '../../frame/use-frame-handle'
import { Callout, Caption, Cursor, SceneShell, Stamp } from '../../kit'
import { useFrame, useTimeline } from '../../stage/clock'
import { beats, interpolate } from '../../stage/motion'
import { motion } from '../../stage/tokens'
import { BOARD, PERSON } from '../../story/ids'
// The app's dialog fades in over 100 ms of the browser's time: scene 04 puts it on the scene's clock.
import { CAMERA_ROOM, fail, fix, merge, openingWorld, pass, submit, targets, topOf } from './shared'

/*
 * The long cut, 12 seconds: a running card goes to Review and its pull request shows pending checks; the checks fail
 * and the ticket opens on why; the agent fixes it and the checks pass; the pull request is merged and the card goes to
 * Done by itself. Every change is a world update of the ticket's pull request, column and run.
 */

// 1. 0–3 s: wide and turned; the card moves to Review on the beat at 1 s; the punch-in lands at 1.5 s.
const SUBMIT = beats(2)
const PUNCH_IN = beats(3) - motion.punchIn.frames
const SUBMITTED = beats(3)
// 2. 2.5–7.5 s: the checks fail on the beat at 2.5 s; the cursor opens the ticket at 3.5 s; the camera frames its pull
// request field, landing at 4.5 s, where the excerpt is read.
const FAIL = beats(5)
const CLICK = beats(7)
const OPENED = beats(8)
const CHECKS = beats(9)
const CLOSE = beats(15)
// 3. 7.5–10 s: back on the card, the agent picks it up at 8 s; the pull-back lands at 9 s and the checks pass at 9.5 s.
const BACK = beats(16)
const FIX = beats(16)
const PULL_BACK = beats(17)
const PULLED_BACK = beats(18)
const PASS = beats(19)
// 4. 10–12 s: merged on the bar line at 10 s; the stamp lands at 11.5 s.
const MERGE = beats(20)
const STAMP = beats(23)

/** The first close-up of the card: its 11 px chip is 26 px at this scale. */
const CARD_SCALE = 2.4
/** The card with its run line, which is 40 app px more of it; the line's 11 px is 24 px at this scale. */
const RUN_SCALE = 2.2
const RUN_LINE = 40
/** How much of the two columns the pull-back shows, from their tops in the app's px. */
const COLUMN_TOP = 280
/** The stage px over the two columns that the callout stands in. */
const CALLOUT_ROOM = 80

export default function PullRequestLong() {
  const frame = useFrame()
  const [world] = useState(openingWorld)
  const app = useFrameHandle('app')
  const safe = useSafeArea()
  const above = { ...safe, height: safe.height - CAMERA_ROOM.long }
  // The card in Review, measured before the dialog hides it: the shot after the dialog comes back to it.
  const [cardInFrame, setCardInFrame] = useState<Rect | null>(null)
  const [cardAt, setCardAt] = useState<Rect | null>(null)
  const columns = around([app.rectInFrame(targets.review), app.rectInFrame(targets.done)])
  const camera = useCamera('app', [
    { at: 0, to: 'wide' },
    { at: PUNCH_IN, to: targets.card, area: above, maxScale: CARD_SCALE },
    // The ticket as it opens over the board, then its failing check: the excerpt is the point of the beat.
    { at: CLICK + 1, to: targets.dialog, area: above, frames: OPENED - CLICK - 1 },
    { at: CHECKS - motion.punchIn.frames, to: targets.failing, area: above },
    // The card again, with room for its run line, as the dialog closes.
    {
      at: CLOSE,
      to: cardInFrame ? { ...cardInFrame, height: cardInFrame.height + RUN_LINE } : targets.card,
      area: above,
      maxScale: RUN_SCALE,
      frames: BACK - CLOSE,
    },
    // Review and Done, down to their first cards: the card is about to cross from one to the other.
    {
      at: PULL_BACK,
      to: columns ? topOf(columns, COLUMN_TOP) : 'wide',
      // Room above the columns for the callout, which stands over their headers otherwise.
      area: { ...above, y: above.y + CALLOUT_ROOM, height: above.height - CALLOUT_ROOM },
      frames: PULLED_BACK - PULL_BACK,
    },
  ])
  // Turned at first; flat before the card moves and the callout points at it.
  const tilt = interpolate(frame, [beats(0.5), SUBMIT - 3], [1, 0], motion.glide)

  useTimeline([
    { at: SUBMIT - APP_LAG, run: () => app.update(submit) },
    { at: SUBMIT, run: () => playSound('slide-metal') },
    { at: PUNCH_IN, run: () => playSound('whoosh') },
    { at: FAIL - APP_LAG, run: () => app.update(fail) },
    { at: FAIL, run: () => playSound('error') },
    { at: CLICK - beats(1), run: () => setCardInFrame(app.rectInFrame(targets.card)) },
    { at: CLICK - beats(1), run: () => setCardAt(app.rect(targets.card)) },
    { at: CLICK - APP_LAG, run: () => app.click(targets.card) },
    { at: CLICK + 1, run: () => playSound('whoosh', { gain: 0.6 }) },
    { at: CHECKS - motion.punchIn.frames, run: () => playSound('whoosh') },
    { at: CLOSE - APP_LAG, run: () => app.press('Escape') },
    { at: CLOSE, run: () => playSound('whoosh') },
    { at: FIX - APP_LAG, run: () => app.update(fix) },
    { at: PULL_BACK, run: () => playSound('whoosh') },
    { at: PASS - APP_LAG, run: () => app.update(pass) },
    { at: PASS, run: () => playSound('success') },
    { at: MERGE - APP_LAG, run: () => app.update(merge) },
    { at: MERGE, run: () => playSound('slide-metal') },
  ])

  const card = app.rect(targets.card)
  const failing = app.rect(targets.failing)
  return (
    <SceneShell
      scrim="bottom"
      caption={
        <>
          <Caption index={0} until={beats(9)} />
          <Caption index={1} from={beats(17)} />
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
        // The board is wider than the frame: Review and Done are past its right edge until it scrolls to them.
        scrollTo={targets.review}
      />
      {card && (
        <>
          <Callout text="submitted for review" rect={card} side="top" from={SUBMITTED - 5} until={SUBMITTED + 50} />
          <Callout
            text="it moves to Done when it is merged"
            rect={card}
            side="top"
            from={PULL_BACK - 8}
            until={STAMP - 2}
            sound={false}
          />
        </>
      )}
      {failing && (
        <Callout
          text="why it failed, on the ticket"
          rect={failing}
          side="left"
          from={CHECKS - 3}
          until={CLOSE - beats(0.5)}
        />
      )}
      {cardAt && <Cursor path={[{ at: CLICK, to: cardAt, click: true }]} until={CLICK + beats(1)} />}
      <Stamp text="Merged" at={STAMP} center={card ?? undefined} />
    </SceneShell>
  )
}
