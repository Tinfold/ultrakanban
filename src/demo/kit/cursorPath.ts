import { easeInCubic, interpolate } from '../stage/motion'
import { motion, space } from '../stage/tokens'
import { centerOf, clamp, type Point, type Rect } from './geometry'

/** A place the cursor goes to: `at` is the frame it arrives. `to` is a point, or a rectangle for its centre. */
export type CursorStop = { at: number; to: Point | Rect; click?: boolean }

const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y)

/** The frames a way takes: from `hop` for a short one to `cross` for the width of the stage. */
export const travelFrames = (length: number, stageWidth: number) =>
  Math.round(interpolate(length / stageWidth, [0.15, 1], [motion.hop.frames, motion.cross.frames]))

/** The frame the cursor comes in: it glides a short way to its first stop. */
export const cursorStart = (path: CursorStop[]) => path[0].at - motion.hop.frames

/** Where the cursor's tip is at a frame. */
export function cursorAt(path: CursorStop[], frame: number, stageWidth: number): Point {
  const next = path.findIndex((stop) => frame < stop.at)
  if (next === -1) return centerOf(path[path.length - 1].to)
  const to = centerOf(path[next].to)
  const before = next > 0 ? path[next - 1] : null
  const from = before ? centerOf(before.to) : { x: to.x + space(16), y: to.y + space(12) }
  const { at } = path[next]
  // A click is over before it goes on, and it is on its way for at least one frame.
  const free = before ? before.at + (before.click ? motion.press.frames + motion.release.frames : 0) : -Infinity
  const length = distance(from, to)
  const start = Math.min(at - 1, Math.max(free, at - (before ? travelFrames(length, stageWidth) : motion.hop.frames)))
  const part = interpolate(frame, [start, at], [0, 1], motion.hop)
  if (length === 0) return to
  // A hand moves in a shallow arc.
  const bow = Math.min(length * 0.1, space(10)) * Math.sin(Math.PI * part)
  return {
    x: from.x + (to.x - from.x) * part + ((to.y - from.y) / length) * bow,
    y: from.y + (to.y - from.y) * part - ((to.x - from.x) / length) * bow,
  }
}

/** The cursor's blur along its way at a frame, in stage px, and the way's angle in degrees. */
export function cursorBlur(path: CursorStop[], frame: number, stageWidth: number) {
  const a = cursorAt(path, frame - 1, stageWidth)
  const b = cursorAt(path, frame, stageWidth)
  return {
    blur: clamp(distance(a, b) / space(4) - 0.5, 0, motion.cursorBlur),
    angle: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI,
  }
}

/** The cursor's size `age` frames after a click: pressed, then let go with a small bounce. */
export function pressScale(age: number): number {
  const { press, release } = motion
  if (age <= press.frames) return interpolate(age, [0, press.frames], [1, press.scale], { easing: easeInCubic })
  return interpolate(age - press.frames, [0, release.frames], [press.scale, 1], release)
}
