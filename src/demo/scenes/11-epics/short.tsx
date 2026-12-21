import { useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import { DESKTOP } from '../../frame/sizes'
import { useCamera, useSafeArea } from '../../frame/use-camera'
import { APP_LAG, useFrameHandle } from '../../frame/use-frame-handle'
import { Callout, Caption, SceneShell } from '../../kit'
import { useTimeline } from '../../stage/clock'
import { beats } from '../../stage/motion'
import { motion } from '../../stage/tokens'
import { BOARD, PERSON } from '../../story/ids'
import { BLOCKED, BLOCKER, CAMERA_ROOM, claim, merge, openingWorld, targets } from './shared'

/*
 * The short cut, 2 seconds: one moment, framed for a phone (the desktop board, close on the card). A card that is
 * blocked by #67: #67 is merged at 0.5 s, the mark goes on the beat at 1 s, and the agent's avatar pops onto the card at
 * 1.5 s. The merge is said in a callout, and the board answers on the next beat: its sound is the merge's.
 */

const MERGED = beats(1)
const MARK_GOES = beats(2)
const AVATAR = beats(3)
const PUNCH_IN = beats(2) - motion.punchIn.frames

export default function EpicsShort() {
  const [world] = useState(() => openingWorld(BLOCKED.id))
  const app = useFrameHandle('app')
  const safe = useSafeArea()
  const above = { ...safe, height: safe.height - CAMERA_ROOM.short }
  const camera = useCamera('app', [
    // The card, close, with room for the callout above it.
    { at: 0, to: targets.card(BLOCKED.number), area: above, maxScale: 2.2 },
    // Closer, landing on the beat at 1 s, as its mark goes.
    { at: PUNCH_IN, to: targets.card(BLOCKED.number), area: above, maxScale: 2.8 },
  ])

  useTimeline([
    { at: PUNCH_IN, run: () => playSound('whoosh') },
    { at: MARK_GOES - APP_LAG, run: () => app.update(merge(BLOCKER.id)) },
    { at: AVATAR - APP_LAG, run: () => app.update(claim(BLOCKED.id, BLOCKED.agent)) },
    { at: AVATAR, run: () => playSound('pop') },
  ])

  const card = app.rect(targets.card(BLOCKED.number))
  return (
    <SceneShell scrim="bottom" caption={<Caption index={0} />}>
      <AppFrame
        id="app"
        {...DESKTOP}
        world={world}
        route={`/b/${BOARD}`}
        actor={PERSON}
        camera={camera}
        scrollTo={targets.inProgress}
      />
      {card && <Callout text={`#${BLOCKER.number} merged`} rect={card} side="top" from={MERGED - 9} sound="success" />}
    </SceneShell>
  )
}
