import { useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import { around } from '../../frame/camera'
import { DESKTOP } from '../../frame/sizes'
import { useCamera, useSafeArea } from '../../frame/use-camera'
import { APP_LAG, useFrameHandle } from '../../frame/use-frame-handle'
import { Caption, Cursor, Ring, SceneShell } from '../../kit'
import { useTimeline } from '../../stage/clock'
import { beats } from '../../stage/motion'
import { motion, space } from '../../stage/tokens'
import { BOARD, NUMBERS, PERSON } from '../../story/ids'
import { CAMERA_ROOM, handlers, lowerPart, openingWorld, SHORT_CARD, targets, toInProgress, topOf } from './shared'

/*
 * The short cut, 2 seconds: one card goes from Todo to In Progress under the cursor and lands on the beat at 1 s; its
 * priority and tag then get a ring. The desktop board, close on the two columns (a phone-size frame shows one column
 * at a time, so the move would be a scroll).
 */

const PICK = beats(1)
const MOVE = beats(2)
const TO_CARD = beats(3) - motion.punchIn.frames
const RING = beats(3)
/** How much of the two columns the first shot shows, from their tops in the app's px: three cards of Todo. */
const COLUMN_TOP = 520

export default function BoardShort() {
  const [world] = useState(openingWorld)
  const app = useFrameHandle('app')
  const safe = useSafeArea()
  const above = { ...safe, height: safe.height - CAMERA_ROOM.short }
  const card = app.rectInFrame(targets.short)
  const columns = around([app.rectInFrame(targets.todo), app.rectInFrame(targets.inProgress)])
  const camera = useCamera('app', [
    { at: 0, to: columns ? topOf(columns, COLUMN_TOP) : [targets.short, targets.inProgressHeader], area: above },
    { at: TO_CARD, to: card ? lowerPart(card) : targets.short, area: above },
  ])

  useTimeline([
    { at: MOVE - APP_LAG, run: () => app.update(toInProgress(SHORT_CARD.number)) },
    { at: MOVE, run: () => playSound('slide-metal') },
    { at: TO_CARD, run: () => playSound('whoosh') },
  ])

  const cardRect = app.rect(targets.short)
  const inProgress = app.rect(targets.inProgress)
  const landing = app.rect({ ticket: NUMBERS.pastedTables })
  const drop = landing && { ...landing, y: landing.y + landing.height + 8 * camera.scale }
  const priority = app.rect(targets.shortPriority)
  const tag = app.rect({ ticket: SHORT_CARD.number, text: 'sync' })
  void cardRect
  void inProgress
  void BOARD
  return (
    <SceneShell scrim="bottom" caption={<Caption index={0} />}>
      <AppFrame
        id="app"
        {...DESKTOP}
        world={world}
        handlers={handlers}
        route={`/b/${BOARD}`}
        actor={PERSON}
        camera={camera}
      />
      {cardRect && drop && (
        <Cursor
          path={[
            { at: PICK, to: cardRect, click: true },
            { at: MOVE, to: drop },
          ]}
          until={MOVE + beats(1)}
        />
      )}
      {priority && <Ring rect={priority} from={RING} padding={space(1)} corner={8} />}
      {tag && <Ring rect={tag} from={RING} padding={space(0.5)} corner={12} />}
    </SceneShell>
  )
}
