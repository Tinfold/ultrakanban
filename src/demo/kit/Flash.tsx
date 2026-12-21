import { useFrame } from '../stage/clock'
import { flashColor, motion } from '../stage/tokens'

/** A white flash over the whole stage, for a smash cut or an impact. */
export function Flash({ at = 0 }: { at?: number }) {
  const age = useFrame() - at
  if (age < 0 || age >= motion.flash.frames) return null
  return (
    <div
      data-kit="flash"
      style={{ position: 'absolute', inset: 0, background: flashColor, opacity: motion.flash.opacity }}
    />
  )
}
