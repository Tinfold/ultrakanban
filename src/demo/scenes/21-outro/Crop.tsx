import { useState, type ReactNode } from 'react'
import { AppFrame } from '../../frame/AppFrame'
import { DESKTOP } from '../../frame/sizes'
import { useCamera, type Shot } from '../../frame/use-camera'
import { APP_LAG, useFrameHandle } from '../../frame/use-frame-handle'
import { useFrame, useTimeline } from '../../stage/clock'
import { BOARD, PERSON } from '../../story/ids'
import { merged, openingWorld, targets } from './shared'
import type { DemoWorld } from '../../mock/world'

type Handle = ReturnType<typeof useFrameHandle>

/** How much the app is dimmed under a title card, so that the type stands on a calm ground. */
const DIM = 0.4

/**
 * A layer of the scene: shown from frame `from` to frame `until`, dimmed under the title card. The layers stand on one
 * another and each is mounted from the start (the app loads while the scene is mounted early), so one is switched on a
 * frame early: an iframe layer is painted and removed one frame late.
 */
function Layer({ from, until, children }: { from: number; until: number; children: ReactNode }) {
  const frame = useFrame()
  const shown = frame >= from - 1 && frame < until - 1
  return (
    <div style={{ position: 'absolute', inset: 0, visibility: shown ? 'visible' : 'hidden', opacity: DIM }}>
      {children}
    </div>
  )
}

type Props = {
  id: string
  from: number
  until: number
  /** The camera's shots, from the frame's handle. */
  shots: (app: Handle) => Shot[]
  /**
   * The board's column to bring to the middle of the frame: the desktop frame shows four of the board's columns, and a
   * close shot of the one at its edge would show the frame's edge.
   */
  center?: string
  /** The world, `openingWorld` by default. */
  world?: () => DemoWorld
}

/** A small crop of the board at `shipped`: the shots say which part. */
export function Crop({ id, from, until, shots, center, world: makeWorld = openingWorld }: Props) {
  const [world] = useState(makeWorld)
  const app = useFrameHandle(id)
  const camera = useCamera(id, shots(app))
  return (
    <Layer from={from} until={until}>
      <AppFrame
        id={id}
        {...DESKTOP}
        world={world}
        route={`/b/${BOARD}`}
        actor={PERSON}
        camera={camera}
        scrollTo={center}
      />
    </Layer>
  )
}

type MergeProps = Props & {
  /** The frame the card is merged on, as the app draws it. */
  mergeAt: number
}

/** The same board with Review and Done in view, where the tour's card is merged and goes from one to the other. */
export function MergeCrop({ id, from, until, mergeAt, shots }: MergeProps) {
  const [world] = useState(openingWorld)
  const app = useFrameHandle(id)
  const camera = useCamera(id, shots(app))
  useTimeline([{ at: mergeAt - APP_LAG, run: () => app.update(merged) }])
  return (
    <Layer from={from} until={until}>
      <AppFrame
        id={id}
        {...DESKTOP}
        world={world}
        route={`/b/${BOARD}`}
        actor={PERSON}
        camera={camera}
        scrollTo={targets.review}
      />
    </Layer>
  )
}
