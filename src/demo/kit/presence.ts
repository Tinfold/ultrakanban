import type { CSSProperties } from 'react'
import { FPS } from '../config'
import { interpolate, spring } from '../stage/motion'
import { motion, space } from '../stage/tokens'

/** `pop` from 0 to 1, with its overshoot. It ends at exactly 1, so that what rests stands on whole pixels. */
export const popAt = (age: number) => (age >= motion.pop.frames ? 1 : spring({ frame: age, fps: FPS, ...motion.pop }))
export const snapAt = (age: number) => interpolate(age, [0, motion.snap.frames], [0, 1], motion.snap)
export const focusAt = (age: number) => interpolate(age, [0, motion.focus.frames], [0, 1], motion.focus)

/** The blur of arriving type, or nothing once it is sharp. */
export const blurAt = (age: number) => {
  const blur = (1 - focusAt(age)) * motion.focus.blur
  return blur > 0 ? `blur(${blur}px)` : undefined
}

/**
 * Where something is in its life: it starts to arrive at `from` and is gone at `until` (its exit ends there). Without
 * `until` it stays to the cut. `out` goes from 0 to 1 in the exit.
 */
export function presence(frame: number, from: number, until = Infinity) {
  const age = frame - from
  return {
    age,
    visible: age >= 0 && frame < until,
    out: until === Infinity ? 0 : interpolate(frame, [until - motion.exit.frames, until], [0, 1], motion.exit),
  }
}

/** The arrival and the exit of a small panel: a move of `rise` px, a scale and an opacity together. */
export function panelMotion(age: number, out: number, { rise = space(2) }: { rise?: number } = {}): CSSProperties {
  const left = 1 - popAt(age)
  if (left === 0 && out === 0) return {}
  return {
    opacity: focusAt(age) * (1 - out),
    transform: `translateY(${left * rise - out * space(1)}px) scale(${1 - left * 0.16 - out * 0.04})`,
  }
}

/** The arrival of something that hits: from `scale` and from blurred to sharp. `age` counts from `at - motion.land`. */
export function slamMotion(
  age: number,
  out: number,
  scale: number,
): { opacity: number; scale: number; filter?: string } {
  return {
    opacity: focusAt(age) * (1 - out),
    scale: 1 + (scale - 1) * (1 - snapAt(age)) - out * 0.04,
    filter: blurAt(age),
  }
}

/**
 * The offset of an impact at a frame, in whole stage px: back and forth, and less each time. It is 0 before `from` and
 * after its last frame.
 */
export function shake(
  frame: number,
  {
    from,
    frames = motion.shake.frames,
    amplitude = motion.shake.amplitude,
  }: { from: number; frames?: number; amplitude?: number },
): { x: number; y: number } {
  const age = frame - from
  if (age < 0 || age >= frames) return { x: 0, y: 0 }
  const size = amplitude * (1 - age / frames) * (age % 2 === 0 ? 1 : -1)
  return { x: Math.round(size), y: Math.round(-size / 2) }
}
