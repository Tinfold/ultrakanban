import { useFrame } from '../../stage/clock'
import { interpolate } from '../../stage/motion'
import { motion } from '../../stage/tokens'

/** What the logo stands on: the board dimmed behind it, most in the middle. It is in as the logo lands, at `at`. */
export function Veil({ at }: { at: number }) {
  const from = at - motion.land
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        background: 'radial-gradient(ellipse at center, rgb(10 10 10 / 0.78), rgb(10 10 10 / 0.34) 80%)',
        opacity: interpolate(useFrame(), [from, from + motion.snap.frames], [0, 1], motion.snap),
      }}
    />
  )
}
