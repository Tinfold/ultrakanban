import { useId } from 'react'
import { useFrame } from '../stage/clock'
import { interpolate } from '../stage/motion'
import { accent, accentEnd, motion, radius, space, stroke } from '../stage/tokens'
import { grow, insetStyle, type Rect } from './geometry'
import { presence } from './presence'

type Props = {
  rect: Rect
  from?: number
  until?: number
  /** The room between the rectangle and the line. */
  padding?: number
  /** The corner radius of what it goes around. */
  corner?: number
}

/** A thin outline that draws itself around a rectangle, then breathes once. */
export function Ring({ rect, from = 0, until, padding = space(1), corner = radius.sm }: Props) {
  const gradient = useId()
  const { visible, age, out } = presence(useFrame(), from, until)
  if (!visible) return null
  const drawn = interpolate(age, [0, motion.trace.frames], [0, 1], motion.trace)
  const { frames } = motion.breathe
  const breath = interpolate(age - motion.trace.frames, [0, frames / 2, frames], [0, 1, 0], motion.breathe)
  const gap = padding + breath * space(1)
  const box = insetStyle(grow(rect, gap + stroke.ring))
  return (
    <svg data-kit="ring" style={{ ...box, overflow: 'visible', opacity: 1 - out }}>
      <linearGradient id={gradient}>
        <stop offset="0" stopColor={accent} />
        <stop offset="1" stopColor={accentEnd} />
      </linearGradient>
      <rect
        x={stroke.ring / 2}
        y={stroke.ring / 2}
        width={Number(box.width) - stroke.ring}
        height={Number(box.height) - stroke.ring}
        rx={corner + gap}
        fill="none"
        stroke={`url(#${gradient})`}
        strokeWidth={stroke.ring}
        pathLength={1}
        strokeDasharray={drawn < 1 ? `${drawn} 1` : undefined}
      />
    </svg>
  )
}
