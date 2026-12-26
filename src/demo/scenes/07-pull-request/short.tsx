import { useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import { around } from '../../frame/camera'
import { DESKTOP } from '../../frame/sizes'
import { useCamera, useSafeArea } from '../../frame/use-camera'
import { APP_LAG, useFrameHandle } from '../../frame/use-frame-handle'
import { Caption, SceneShell, Stamp } from '../../kit'
import { useTimeline } from '../../stage/clock'
import { beats } from '../../stage/motion'
import { motion } from '../../stage/tokens'
import { BOARD, PERSON } from '../../story/ids'
import { CAMERA_ROOM, merge, pass, reviewWorld, targets, topOf } from './shared'

/*
 * The short cut, 4 seconds: one card, close, on the desktop board. Its pull request's checks turn green on the beat at
 * 1 s; the camera pulls back to Review and Done, and on the bar line at 2 s the pull request is merged and the card
 * goes to Done by itself; the stamp lands on the next beat.
 */

const PASS = beats(2)
const PULL_BACK = beats(3) - motion.pullBack.frames
const MERGE = beats(4)
const PUNCH_IN = beats(5) - motion.punchIn.frames
const STAMP = beats(5)

/** How much of the two columns the pull-back shows, from their tops in the app's px. */
const COLUMN_TOP = 420

export default function PullRequestShort() {
  const [world] = useState(() => reviewWorld('pending'))
  const app = useFrameHandle('app')
  const safe = useSafeArea()
  const above = { ...safe, height: safe.height - CAMERA_ROOM.short }
  const columns = around([app.rectInFrame(targets.review), app.rectInFrame(targets.done)])
  const card = app.rect(targets.card)
  const camera = useCamera('app', [
    // The card with its pull request's chip and its checks, as big as the frame lets it be.
    { at: 0, to: targets.card, area: above, maxScale: 2.8 },
    // Review and Done, down to their first cards: the card is about to cross from one to the other.
    { at: PULL_BACK, to: columns ? topOf(columns, COLUMN_TOP) : 'wide', area: above, frames: motion.pullBack.frames },
    // The card in Done, close, as the stamp lands on it.
    { at: PUNCH_IN, to: targets.card, area: above, maxScale: 2.8 },
  ])

  useTimeline([
    { at: PASS - APP_LAG, run: () => app.update(pass) },
    { at: PASS, run: () => playSound('success') },
    { at: PULL_BACK, run: () => playSound('whoosh') },
    { at: MERGE - APP_LAG, run: () => app.update(merge) },
    { at: MERGE, run: () => playSound('slide-metal') },
    { at: PUNCH_IN, run: () => playSound('whoosh') },
  ])

  return (
    <SceneShell scrim="bottom" caption={<Caption index={0} />}>
      <AppFrame
        id="app"
        {...DESKTOP}
        world={world}
        route={`/b/${BOARD}`}
        actor={PERSON}
        camera={camera}
        // The board is wider than the frame: Review and Done are past its right edge until it scrolls to them.
        scrollTo={targets.review}
      />
      <Stamp text="Merged" at={STAMP} center={card ?? undefined} />
    </SceneShell>
  )
}
