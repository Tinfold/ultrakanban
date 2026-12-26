import { useCut, useFrame } from '../stage/clock'
import { color, motion, radius, space } from '../stage/tokens'
import { grow, insetStyle, type Rect } from './geometry'
import { focusAt, presence, snapAt } from './presence'
import { interpolate } from '../stage/motion'
import { useTheme } from './theme'

type Props = {
  rect: Rect
  /** Where it goes next. `at` is the frame it arrives there. */
  moves?: { at: number; to: Rect }[]
  from?: number
  until?: number
  /** The room between the rectangle and the edge of the light. */
  padding?: number
}

/** Dims the stage except for a rounded rectangle. */
export function Spotlight({ rect, moves = [], from = 0, until, padding = space(1) }: Props) {
  const frame = useFrame()
  const { width, height } = useCut()
  const theme = useTheme()
  const { visible, age, out } = presence(frame, from, until)
  if (!visible) return null
  const { frames } = motion.glide
  const lit = moves.reduce((current, { at, to }) => {
    const part = interpolate(frame, [at - frames, at], [0, 1], motion.glide)
    const between = (key: keyof Rect) => current[key] + (to[key] - current[key]) * part
    return { x: between('x'), y: between('y'), width: between('width'), height: between('height') }
  }, rect)
  return (
    <div
      data-kit="spotlight"
      style={{ position: 'absolute', inset: 0, overflow: 'hidden', opacity: focusAt(age) * (1 - out) }}
    >
      <div
        style={{
          // It closes in on the rectangle.
          ...insetStyle(grow(lit, padding + (1 - snapAt(age)) * space(8))),
          borderRadius: radius.md,
          boxShadow: `0 0 0 ${width + height}px ${color.dim[theme]}`,
        }}
      />
    </div>
  )
}
