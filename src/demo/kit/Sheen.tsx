import { useFrame } from '../stage/clock'
import { interpolate } from '../stage/motion'
import { motion, radius, sheen } from '../stage/tokens'
import { insetStyle, type Rect } from './geometry'
import { useTheme } from './theme'

type Props = {
  rect: Rect
  from?: number
  /** The corner radius of what it sweeps across. */
  corner?: number
}

/** A band of light that sweeps once across a rectangle. */
export function Sheen({ rect, from = 0, corner = radius.sm }: Props) {
  const theme = useTheme()
  const age = useFrame() - from
  if (age < 0 || age > motion.sheen.frames) return null
  const x = interpolate(age, [0, motion.sheen.frames], [-100, 100], motion.sheen)
  return (
    <div data-kit="sheen" style={{ ...insetStyle(rect), borderRadius: corner, overflow: 'hidden' }}>
      <div style={{ position: 'absolute', inset: 0, background: sheen[theme], transform: `translateX(${x}%)` }} />
    </div>
  )
}
