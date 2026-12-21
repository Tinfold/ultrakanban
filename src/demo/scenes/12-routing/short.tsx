import { useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import { DESKTOP } from '../../frame/sizes'
import { useCamera, useSafeArea } from '../../frame/use-camera'
import { useFrameHandle } from '../../frame/use-frame-handle'
import { Callout, Caption, Ring, SceneShell } from '../../kit'
import { useTimeline } from '../../stage/clock'
import { beats, readFrames } from '../../stage/motion'
import { motion } from '../../stage/tokens'
import { BOARD, PERSON } from '../../story/ids'
import { CAMERA_ROOM, CARDS, openingWorld, targets } from './shared'

/*
 * The short cut, 4 seconds: one moment, framed for a phone. The desktop board, close on the top of Done, where three
 * cards one under the other were worked at three settings: the camera steps from one to the next on the beats, each
 * with its model and effort, and then closer on the last one's Jev badge.
 */

/** The three cards, top to bottom, and the frame the camera lands on each. */
const STEPS = [
  { card: CARDS.trashTypo, at: 0 },
  { card: CARDS.connection, at: beats(2) },
  { card: CARDS.offlineQueue, at: beats(4) },
] as const
// 3 s: closer on the last card's Jev badge, with the ring.
const BADGE = beats(6)
const BADGE_IN = BADGE - motion.punchIn.frames

/** Each card's callout lands as the camera does; the last one says who picked its setting, and stays to the cut. */
const label = (step: (typeof STEPS)[number], last: boolean) =>
  `${step.card.model}, ${step.card.effort}${last ? ', picked by Jev' : ''}`

/** The share of the safe area's width the cards take; the callouts stand in the rest. */
const CARD_SHARE = 0.64

/** The last card's Jev badge. */
const jevBadge = targets.badge(CARDS.offlineQueue.number, CARDS.offlineQueue.jev)

export default function RoutingShort() {
  const [world] = useState(openingWorld)
  const app = useFrameHandle('app')
  const safe = useSafeArea()
  // The cards stand in the left part of the safe area, above the caption; their callouts in the right part.
  const left = { ...safe, width: safe.width * CARD_SHARE, height: safe.height - CAMERA_ROOM.short }
  const camera = useCamera('app', [
    { at: 0, to: targets.card(STEPS[0].card.number), area: left, maxScale: 2.4 },
    ...STEPS.slice(1).map(({ card, at }) => ({
      at: at - motion.glide.frames,
      to: targets.card(card.number),
      area: left,
      maxScale: 2.4,
    })),
    // Its meta line, with the model and the badge: as close as the camera goes.
    { at: BADGE_IN, to: jevBadge, area: left, padding: 120 },
  ])

  useTimeline([{ at: BADGE_IN, run: () => playSound('whoosh') }])

  const rects = STEPS.map(({ card }) => app.rect(targets.card(card.number)))
  const badge = app.rect(jevBadge)
  return (
    <SceneShell scrim="bottom" caption={<Caption index={0} />}>
      <AppFrame
        id="app"
        {...DESKTOP}
        world={world}
        route={`/b/${BOARD}`}
        actor={PERSON}
        camera={camera}
        scrollTo={targets.done}
      />
      {STEPS.map((step, i) => {
        const rect = rects[i]
        const isLast = i === STEPS.length - 1
        // The first comes as the scene starts; the others start their leader as the camera's glide does.
        const from = i === 0 ? 0 : step.at - motion.draw.frames - motion.land
        const text = label(step, isLast)
        // Up for its reading time once it has landed, then its exit.
        const until = from + motion.draw.frames + motion.land + readFrames(text) + motion.exit.frames
        return (
          rect && (
            <Callout
              key={step.card.number}
              text={text}
              rect={rect}
              side="right"
              from={from}
              until={isLast ? undefined : until}
            />
          )
        )
      })}
      {badge && <Ring rect={badge} from={BADGE - 6} />}
    </SceneShell>
  )
}
