import { interpolate } from '../stage/motion'
import { motion } from '../stage/tokens'

/** The number `age` frames after it starts to roll. */
export const countAt = (age: number, start: number, value: number, frames: number) =>
  interpolate(age, [0, frames], [start, value], motion.count)

const TICK_EVERY = 3

/** The frames a rolling number ticks on: where it reads differently than at the tick before, at most every 3 frames. */
export function countTicks(written: (age: number) => string, frames: number): number[] {
  const ticks: number[] = []
  let last = written(0)
  for (let age = 1; age <= frames; age++) {
    if (written(age) === last || age - (ticks.at(-1) ?? -TICK_EVERY) < TICK_EVERY) continue
    ticks.push(age)
    last = written(age)
  }
  return ticks
}
