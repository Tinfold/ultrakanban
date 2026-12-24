import { BAR_FRAMES, BEAT_FRAMES, BEATS_PER_BAR, FPS } from '../config'

export type Easing = (t: number) => number

export const linear: Easing = (t) => t
export const easeOutExpo: Easing = (t) => (t >= 1 ? 1 : 1 - 2 ** (-10 * t))
export const easeOutCubic: Easing = (t) => 1 - (1 - t) ** 3
export const easeOutBack: Easing = (t) => 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2
export const easeInCubic: Easing = (t) => t ** 3
export const easeInOutCubic: Easing = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2)

/**
 * Maps a frame from one range to another, easing within each pair of points. Outside the input range the value stays at
 * the nearest end; with `clamp: false` it goes on in a straight line.
 */
export function interpolate(
  frame: number,
  inputRange: readonly number[],
  outputRange: readonly number[],
  { easing = linear, clamp = true }: { easing?: Easing; clamp?: boolean } = {},
): number {
  if (inputRange.length < 2 || inputRange.length !== outputRange.length) {
    throw new Error('interpolate needs two ranges of the same length, of at least 2')
  }
  if (inputRange.some((value, i) => i > 0 && !(value > inputRange[i - 1]))) {
    throw new Error(`interpolate needs an increasing input range, got [${inputRange.join(', ')}]`)
  }
  let i = 1
  while (i < inputRange.length - 1 && frame > inputRange[i]) i++
  const t = (frame - inputRange[i - 1]) / (inputRange[i] - inputRange[i - 1])
  const inside = t >= 0 && t <= 1
  const progress = inside ? easing(t) : clamp ? (t < 0 ? 0 : 1) : t
  return outputRange[i - 1] + (outputRange[i] - outputRange[i - 1]) * progress
}

/** The spring `spring()` uses by default: a damping ratio of 0.75, which overshoots by about 3 %. */
export const POP_SPRING = { stiffness: 300, damping: 26, mass: 1 } as const

/** A spring released at frame 0: goes from 0 to 1 and may overshoot. It is 0 before frame 0. */
export function spring({
  frame,
  fps,
  stiffness = POP_SPRING.stiffness,
  damping = POP_SPRING.damping,
  mass = POP_SPRING.mass,
}: {
  frame: number
  fps: number
  stiffness?: number
  damping?: number
  mass?: number
}): number {
  if (frame <= 0) return 0
  const t = frame / fps
  const omega = Math.sqrt(stiffness / mass)
  const ratio = damping / (2 * Math.sqrt(stiffness * mass))
  if (Math.abs(ratio - 1) < 1e-6) return 1 - Math.exp(-omega * t) * (1 + omega * t)
  if (ratio < 1) {
    const damped = omega * Math.sqrt(1 - ratio ** 2)
    const wave = Math.cos(damped * t) + ((ratio * omega) / damped) * Math.sin(damped * t)
    return 1 - Math.exp(-ratio * omega * t) * wave
  }
  const root = omega * Math.sqrt(ratio ** 2 - 1)
  const slow = -ratio * omega + root
  const fast = -ratio * omega - root
  return 1 + (fast * Math.exp(slow * t) - slow * Math.exp(fast * t)) / (slow - fast)
}

/** Lengths in frames. */
export const seconds = (n: number) => Math.round(n * FPS)
export const beats = (n: number) => Math.round(n * BEAT_FRAMES)
export const bars = (n: number) => Math.round(n * BAR_FRAMES)

/** Where a frame is in the music: bars and beats counted from 1, a beat within its bar. */
export const gridAt = (frame: number) => ({
  bar: Math.floor(frame / BAR_FRAMES) + 1,
  beat: (Math.floor(frame / BEAT_FRAMES) % BEATS_PER_BAR) + 1,
})

/** How long a text has to stay up to be read: half a second, and 0.3 s a word. Accent marks don't count. */
export function readFrames(text: string): number {
  const words = text.replaceAll('*', '').split(/\s+/).filter(Boolean).length
  return 15 + 9 * words
}
