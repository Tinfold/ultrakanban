import { useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import type { Rect } from '../../frame/camera'
import { DESKTOP } from '../../frame/sizes'
import { useCamera, useSafeArea } from '../../frame/use-camera'
import { APP_LAG, useFrameHandle } from '../../frame/use-frame-handle'
import { Callout, Caption, Cursor, Ring, SceneShell, Stamp } from '../../kit'
import { useTimeline } from '../../stage/clock'
import { beats } from '../../stage/motion'
import { motion } from '../../stage/tokens'
import { BOARD, PERSON } from '../../story/ids'
import { CAMERA_ROOM, handlers, openingWorld, startRun, targets, topOf } from './shared'

/*
 * The long cut, 8 seconds: the card of a big ticket waits with its badge, the ticket opens on the agent's plan, the
 * cursor approves it, and back on the card the badge is gone and the run starts.
 */

// 1. 0–2.5 s: wide, then the punch-in onto the card, landing on the beat at 0.5 s; the ring and its callout. The
// callout needs its reading time before the click, so the wide shot is short.
const PUNCH_IN = beats(1) - motion.punchIn.frames
const MARK = beats(0.5)
const CARD_CLICK = beats(5)
// 2. 2.5–6 s: the ticket opens and the camera pulls back to show it (3 s), then punches in on its approval panel (4.5 s);
// the click on the beat at 5 s, the stamp on the next one. The dialog's hold is more than a second: over a shorter one
// the push is as fast as a move, and the check would count the pull-back and the punch-in as one.
const OPEN = CARD_CLICK + 1
const OPENED = beats(6)
const PANEL = beats(9)
const APPROVE = beats(10)
const STAMP = beats(11)
// 3. 6–8 s: the dialog closes, the camera lands on the card at 6.5 s, the run starts on the beat at 7 s.
const CLOSE = beats(12)
const BACK = beats(13)
const RUN = beats(14)

/** The first close-up of the card: its 11 px badge is 26 px at this scale. */
const CARD_SCALE = 2.4
/**
 * The last one: its run line is 24 px at this scale, and coming back from the panel (2.6) is a zoom of 15 % or more.
 */
const RUN_SCALE = 2.2
/** How many app px the card grows by when its run line comes in. */
const RUN_LINE = 40
/** How much of the approval panel the camera frames: its heading, the button and the model it runs with. */
const PANEL_TOP = 150

export default function PlanApprovalLong() {
  const [world] = useState(openingWorld)
  const app = useFrameHandle('app')
  const safe = useSafeArea()
  const above = { ...safe, height: safe.height - CAMERA_ROOM.long }
  // The card in the frame, measured before the dialog hides it: the last shot comes back to it.
  const [cardInFrame, setCardInFrame] = useState<Rect | null>(null)
  // Where the card and the Approve button stand while the cursor goes to them, measured once the camera is on them.
  const [cardAt, setCardAt] = useState<Rect | null>(null)
  const [buttonAt, setButtonAt] = useState<Rect | null>(null)
  const panel = app.rectInFrame(targets.panel)
  const camera = useCamera('app', [
    { at: 0, to: 'wide' },
    { at: PUNCH_IN, to: targets.card, area: above, maxScale: CARD_SCALE },
    // The ticket as it opens over the board.
    { at: OPEN, to: targets.dialog, area: above, frames: OPENED - OPEN },
    { at: PANEL - motion.punchIn.frames, to: panel ? topOf(panel, PANEL_TOP) : targets.panel, area: above },
    // The card again, with room for its run line, as the dialog closes.
    {
      at: CLOSE,
      to: cardInFrame ? { ...cardInFrame, height: cardInFrame.height + RUN_LINE } : targets.card,
      area: above,
      maxScale: RUN_SCALE,
      frames: BACK - CLOSE,
    },
  ])

  useTimeline([
    { at: PUNCH_IN, run: () => playSound('whoosh') },
    { at: CARD_CLICK - beats(1), run: () => setCardInFrame(app.rectInFrame(targets.card)) },
    { at: CARD_CLICK - beats(1), run: () => setCardAt(app.rect(targets.card)) },
    { at: CARD_CLICK - APP_LAG, run: () => app.click(targets.card) },
    { at: OPEN, run: () => playSound('whoosh', { gain: 0.6 }) },
    { at: PANEL - motion.punchIn.frames, run: () => playSound('whoosh') },
    { at: APPROVE - beats(1), run: () => setButtonAt(app.rect(targets.approve)) },
    { at: APPROVE - APP_LAG, run: () => app.click(targets.approve) },
    { at: CLOSE - APP_LAG, run: () => app.press('Escape') },
    { at: CLOSE, run: () => playSound('whoosh') },
    { at: RUN - APP_LAG, run: () => app.update(startRun) },
    { at: RUN, run: () => playSound('success') },
  ])

  const card = app.rect(targets.card)
  return (
    <SceneShell
      scrim="bottom"
      caption={
        <>
          <Caption index={0} until={CARD_CLICK + beats(0.5)} />
          <Caption index={1} from={PANEL} />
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
      />
      {card && (
        <>
          <Ring rect={card} from={MARK} until={CARD_CLICK} corner={12} />
          <Callout text="waiting for your approval" rect={card} side="top" from={MARK} until={CARD_CLICK} />
        </>
      )}
      {cardAt && <Cursor path={[{ at: CARD_CLICK, to: cardAt, click: true }]} until={CARD_CLICK + beats(1)} />}
      {buttonAt && <Cursor path={[{ at: APPROVE, to: buttonAt, click: true }]} until={STAMP} />}
      <Stamp text="Approved" at={STAMP} until={CLOSE + beats(1)} />
    </SceneShell>
  )
}
