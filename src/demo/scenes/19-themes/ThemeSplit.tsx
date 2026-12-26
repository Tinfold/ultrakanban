import { useId, type ReactNode } from 'react'
import { AppFrame } from '../../frame/AppFrame'
import type { Camera, Size } from '../../frame/camera'
import type { DemoWorld } from '../../mock/world'
import { SceneShell } from '../../kit'
import { useCut } from '../../stage/clock'
import { accent, accentEnd, space, stroke } from '../../stage/tokens'
import { BEYOND, DARK, LIGHT, lineAt, useNoBlur } from './shared'

type Props = {
  /** 0 all dark, 1 all light. */
  split: number
  /** The app's viewport: `DESKTOP` or `PHONE`. */
  size: Size
  world: DemoWorld
  route: string
  actor: string
  /** The camera of both frames, computed once on the dark one. */
  camera: Camera
  scrim?: 'bottom' | 'top'
  scrimUntil?: number
  /** The captions, drawn in both layers at the same place: `sound` is false in the light one. */
  caption: (sound: boolean) => ReactNode
  /** What is drawn once, over both layers: the cursor. */
  children?: ReactNode
}

/**
 * The scene twice, a dark frame and a light one on the same world under one camera, the light one clipped to the upper
 * right of a diagonal line that `split` moves across the stage. The line, with its accent and glow, belongs to the
 * stage: the camera moves the app under it.
 */
export function ThemeSplit({ split, size, world, route, actor, camera, scrim, scrimUntil, caption, children }: Props) {
  const { width, height } = useCut()
  useNoBlur(DARK)
  useNoBlur(LIGHT)
  const line = lineAt(split, width, height)
  // The light side of the line, well past the stage on every other side.
  const right = Math.max(width, line.top.x, line.bottom.x) + BEYOND
  const polygon = [
    [line.xAt(-BEYOND), -BEYOND],
    [right, -BEYOND],
    [right, height + BEYOND],
    [line.xAt(height + BEYOND), height + BEYOND],
  ]
  const clipPath = `polygon(${polygon.map(([x, y]) => `${x}px ${y}px`).join(', ')})`
  const frame = { ...size, world, route, actor, camera }
  const shell = { scrim, scrimUntil }
  return (
    <>
      <SceneShell {...shell} caption={caption(true)}>
        <AppFrame id={DARK} {...frame} theme="dark" />
      </SceneShell>
      <div style={{ position: 'absolute', inset: 0, clipPath }}>
        <SceneShell {...shell} theme="light" caption={caption(false)}>
          <AppFrame id={LIGHT} {...frame} theme="light" />
        </SceneShell>
      </div>
      {split > 0 && split < 1 && <Line top={line.top} bottom={line.bottom} width={width} height={height} />}
      {children}
    </>
  )
}

type Point = { x: number; y: number }

/** The edge: 2 px in the accent gradient, from violet at the top to pink at the bottom, with a soft glow. */
function Line({ top, bottom, width, height }: { top: Point; bottom: Point; width: number; height: number }) {
  const id = useId()
  const ends = { x1: top.x, y1: top.y, x2: bottom.x, y2: bottom.y }
  return (
    <svg data-kit="theme-line" width={width} height={height} style={{ position: 'absolute', inset: 0 }}>
      <defs>
        <linearGradient id={`${id}-accent`} gradientUnits="userSpaceOnUse" {...ends}>
          <stop offset="0" stopColor={accent} />
          <stop offset="1" stopColor={accentEnd} />
        </linearGradient>
        <filter id={`${id}-glow`} filterUnits="userSpaceOnUse" x={0} y={0} width={width} height={height}>
          <feGaussianBlur stdDeviation={space(1)} />
        </filter>
      </defs>
      <line
        {...ends}
        stroke={`url(#${id}-accent)`}
        strokeWidth={space(1.5)}
        opacity={0.7}
        filter={`url(#${id}-glow)`}
      />
      <line {...ends} stroke={`url(#${id}-accent)`} strokeWidth={stroke.hair} />
    </svg>
  )
}
