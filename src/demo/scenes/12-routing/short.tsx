import { useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import { DESKTOP } from '../../frame/sizes'
import { useCamera, useSafeArea } from '../../frame/use-camera'
import { useFrameHandle } from '../../frame/use-frame-handle'
import { Callout, Caption, SceneShell } from '../../kit'
import { useTimeline } from '../../stage/clock'
import { beats, readFrames } from '../../stage/motion'
import { motion } from '../../stage/tokens'
import { BOARD, PERSON } from '../../story/ids'
import { CAMERA_ROOM, CARDS, openingWorld, targets } from './shared'

/*
 * The short cut, 4 seconds: one moment, framed for a phone. The desktop board, close on the top of Done, where three
 * cards one under the other were worked at three settings: the camera steps from one to the next on the beats, each
 * with its model and effort, and then back to all three.
 */

/** The three cards, top to bottom, and the frame the camera lands on each. */
const STEPS = [
  { card: CARDS.trashTypo, at: 0 },
  { card: CARDS.connection, at: beats(2) },
  { card: CARDS.offlineQueue, at: beats(4) },
] as const
// 3 s: back to the three of them.
const ALL = beats(6)
const ALL_IN = ALL - motion.pullBack.frames

/** Each card's callout lands as the camera does; the last one stays to the pull-back. */
const label = ({ card }: (typeof STEPS)[number]) => `${card.model}, ${card.effort}`

/** The share of the safe area's width the cards take; the callouts stand in the rest. */
const CARD_SHARE = 0.64

export default function RoutingShort() {
  const [world] = useState(openingWorld)
  const app = useFrameHandle('app')
  const safe = useSafeArea()
  // The cards stand in the left part of the safe area, above the caption; their callouts in the right part.
  const above = { ...safe, height: safe.height - CAMERA_ROOM.short }
  const left = { ...safe, width: safe.width * CARD_SHARE, height: above.height }
  const camera = useCamera('app', [
    { at: 0, to: targets.card(STEPS[0].card.number), area: left, maxScale: 2.4 },
    ...STEPS.slice(1).map(({ card, at }) => ({
      at: at - motion.glide.frames,
      to: targets.card(card.number),
      area: left,
      maxScale: 2.4,
    })),
    { at: ALL_IN, to: STEPS.map(({ card }) => targets.card(card.number)), area: above, move: 'pullBack' },
  ])

  useTimeline([{ at: ALL_IN, run: () => playSound('whoosh') }])

  const rects = STEPS.map(({ card }) => app.rect(targets.card(card.number)))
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
        const text = label(step)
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
              until={isLast ? ALL_IN : until}
            />
          )
        )
      })}
    </SceneShell>
  )
}
