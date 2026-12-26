import { useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import { project, type Rect } from '../../frame/camera'
import { PHONE } from '../../frame/sizes'
import { useCamera, useSafeArea } from '../../frame/use-camera'
import { Caption, PhoneNotification, SceneShell } from '../../kit'
import { useCut, useTimeline } from '../../stage/clock'
import { beats } from '../../stage/motion'
import { color, motion, radius } from '../../stage/tokens'
import { BOARD, PERSON } from '../../story/ids'
import { banners, openingWorld } from './shared'

/*
 * The short cut, 2 seconds: one moment, framed for a phone. The board on a phone that fills the stage, dimmed, and two
 * notifications dropping in over it, the first at frame 8 and the second on the beat at 1 s, as the camera comes in.
 */

const FIRST = 8
const SECOND = beats(2)
const CLOSER_IN = SECOND - motion.punchIn.frames

/** Where the second banner stands under the first, in stage px. */
const STACK = 304

const PHONE_SCREEN = { x: 0, y: 0, ...PHONE } as const

export default function NotificationsShort() {
  const [world] = useState(openingWorld)
  const [messages] = useState(() => banners(world))
  const { width, height } = useCut()
  const safe = useSafeArea()
  // The phone fills the stage, then the camera comes closer: a fit into an area larger than the stage.
  const stage: Rect = { x: 0, y: 0, width, height }
  const closer: Rect = { x: -210, y: -190, width: width + 420, height: height + 380 }
  const camera = useCamera('phone', [
    { at: 0, to: 'wide', area: stage },
    { at: CLOSER_IN, to: 'wide', area: closer },
  ])

  useTimeline([{ at: CLOSER_IN, run: () => playSound('whoosh') }])

  const phone = project(camera, PHONE_SCREEN)
  // The banners stand in the safe area, where the video's own interface leaves them free, under the phone's top.
  const screen: Rect = { ...safe, height: safe.height }
  return (
    <SceneShell scrim="bottom" caption={<Caption index={0} />}>
      <AppFrame id="phone" {...PHONE} world={world} actor={PERSON} route={`/b/${BOARD}`} camera={camera} />
      <div
        style={{
          position: 'absolute',
          left: phone.x,
          top: phone.y,
          width: phone.width,
          height: phone.height,
          borderRadius: radius.md * camera.scale,
          background: color.dim.dark,
        }}
      />
      {messages.slice(0, 2).map((banner, i) => (
        <PhoneNotification
          key={banner.title}
          rect={{ ...screen, y: screen.y + i * STACK, height: screen.height - i * STACK }}
          from={[FIRST, SECOND][i]}
          {...banner}
        />
      ))}
    </SceneShell>
  )
}
