import { easeInOutCubic, linear, type Easing } from '../stage/motion'
import { motion } from '../stage/tokens'

/*
 * The camera as plain values, without React or the DOM. A camera says where a frame stands on the stage: its top left
 * corner in stage px, and its scale. A shot is what a scene asks for; a stop is a shot whose target has been measured.
 */

export type Size = { width: number; height: number }
export type Rect = { x: number; y: number } & Size
/** `blur` is the motion blur in stage px, which `useCamera` sets on the fast frames of a move. */
export type Camera = { x: number; y: number; scale: number; blur?: number }

export type CameraOptions = {
  /** Where on the stage the rectangle goes. */
  area: Rect
  /** Stage px to keep free inside the area. */
  padding?: number
  maxScale?: number
}

/** The closest a camera goes by itself: a 13 px label of the app is then 39 px high on the stage. */
const MAX_SCALE = 3

/** The camera that fits a rectangle of the frame into an area of the stage, in its middle. */
export function cameraOn(rect: Rect, { area, padding = 0, maxScale = MAX_SCALE }: CameraOptions): Camera {
  const scale = Math.min((area.width - 2 * padding) / rect.width, (area.height - 2 * padding) / rect.height, maxScale)
  return centred(rect, area, scale)
}

function centred(rect: Rect, area: Rect, scale: number): Camera {
  const middle = centreOf(area)
  return {
    x: middle.x - (rect.x + rect.width / 2) * scale,
    y: middle.y - (rect.y + rect.height / 2) * scale,
    scale,
  }
}

const centreOf = ({ x, y, width, height }: Rect) => ({ x: x + width / 2, y: y + height / 2 })

/** The smallest rectangle around all of them, or null while one is missing. */
export function around(rects: readonly (Rect | null)[]): Rect | null {
  if (rects.length === 0 || rects.some((rect) => !rect)) return null
  const all = rects as Rect[]
  const x = Math.min(...all.map((rect) => rect.x))
  const y = Math.min(...all.map((rect) => rect.y))
  const right = Math.max(...all.map((rect) => rect.x + rect.width))
  const bottom = Math.max(...all.map((rect) => rect.y + rect.height))
  return { x, y, width: right - x, height: bottom - y }
}

/** Where a rectangle of the frame is on the stage. */
export const project = ({ x, y, scale }: Camera, rect: Rect): Rect => ({
  x: x + rect.x * scale,
  y: y + rect.y * scale,
  width: rect.width * scale,
  height: rect.height * scale,
})

export type MoveName = 'punchIn' | 'pullBack' | 'glide' | 'cut'

/** How far past its end a punch-in goes, as a share of its way, and the share of its time it has to get there. */
const OVERSHOOT = 0.03
const PEAK = 0.6

/** Each move's way from 0 to 1. */
const CURVES: Record<MoveName, Easing> = {
  punchIn: (t) =>
    t < PEAK
      ? (1 + OVERSHOOT) * motion.punchIn.easing(t / PEAK)
      : 1 + OVERSHOOT * (1 - easeInOutCubic((t - PEAK) / (1 - PEAK))),
  pullBack: motion.pullBack.easing,
  glide: motion.glide.easing,
  cut: linear,
}

/** A measured shot: the camera it lands on and how it gets there. */
export type Stop = {
  /** The frame its move starts. */
  at: number
  move: MoveName
  /** The length of the move. */
  frames: number
  to: Camera
  /** Whether the camera keeps zooming in between this move and the next. */
  push: boolean
  /** The point of the stage the push zooms in on. */
  focus: { x: number; y: number }
}

export type StopOptions = CameraOptions & { at: number; move?: MoveName; frames?: number; push?: boolean }

/** Shots whose scales are this close are at the same scale: going from one to the other is a glide. */
const SAME_SCALE = 1.05

/** The stop that follows the others, on a rectangle of the frame. The first one has no move: the camera is just there. */
export function nextStop(stops: readonly Stop[], rect: Rect, options: StopOptions): Stop {
  const { at, area, push = true } = options
  const focus = centreOf(area)
  const to = cameraOn(rect, options)
  const last = stops.at(-1)
  if (!last) return { at, move: 'cut', frames: 0, to, push, focus }

  const ratio = to.scale / last.to.scale
  const move = options.move ?? (ratio > SAME_SCALE ? 'punchIn' : ratio < 1 / SAME_SCALE ? 'pullBack' : 'glide')
  const frames = move === 'cut' ? 0 : (options.frames ?? motion[move].frames)
  // A glide only pans, so it goes on at the scale the push before it has reached.
  return {
    at,
    move,
    frames,
    to: move === 'glide' ? centred(rect, area, cameraAt(stops, at, at).scale) : to,
    push,
    focus,
  }
}

/**
 * The camera at a frame. `until` is where the last stop's push ends: the start of the next move or the end of the
 * scene. A move that starts before the one ahead of it has landed goes on from where the camera is.
 */
export function cameraAt(stops: readonly Stop[], frame: number, until: number): Camera {
  let camera = stops[0].to
  for (const [i, stop] of stops.entries()) {
    if (i > 0 && stop.at > frame) break
    const end = stops[i + 1]?.at ?? until
    camera = cameraOfStop(stop, camera, Math.min(frame, end), end)
  }
  return camera
}

function cameraOfStop({ at, move, frames, to, push, focus }: Stop, from: Camera, frame: number, end: number): Camera {
  const landed = at + frames
  if (frame < landed) return between(from, to, CURVES[move]((frame - at) / frames))
  if (!push || frame <= landed) return to
  const zoom = 1 + motion.push.zoom * motion.push.easing((frame - landed) / (end - landed))
  return {
    x: focus.x + (to.x - focus.x) * zoom,
    y: focus.y + (to.y - focus.y) * zoom,
    scale: to.scale * zoom,
  }
}

/** Part of the way from one camera to another. Each step multiplies the scale, so a zoom is as fast near as far. */
function between(from: Camera, to: Camera, t: number): Camera {
  const ratio = to.scale / from.scale
  const share = Math.abs(ratio - 1) < 1e-6 ? t : (ratio ** t - 1) / (ratio - 1)
  const mix = (a: number, b: number) => a + (b - a) * share
  return { x: mix(from.x, to.x), y: mix(from.y, to.y), scale: mix(from.scale, to.scale) }
}

/**
 * The motion blur at a frame, in stage px: in proportion to how far the frame's fastest corner travels until the next
 * frame, and at most `max`, which the fastest frame of a full punch-in has. It is 0 at rest and during a push.
 */
export function blurAt(
  stops: readonly Stop[],
  frame: number,
  until: number,
  { size, stage, max = motion.blur }: { size: Size; stage: Size; max?: number },
): number {
  const current = stops.findLast((stop) => stop.at <= frame)
  if (!current || frame >= current.at + current.frames) return 0
  const travel = cornerTravel(cameraAt(stops, frame, until), cameraAt(stops, frame + 1, until), size)
  return max * Math.min(1, travel / fullSpeed(stage))
}

/** How much closer a full punch-in gets. */
const FULL_ZOOM = 2

/** How far a corner travels in the fastest frame of a full punch-in: one into the middle of a frame as big as the stage. */
function fullSpeed(stage: Size): number {
  const area = { x: 0, y: 0, ...stage }
  const wide = nextStop([], area, { at: 0, area, push: false })
  const close = nextStop([wide], area, { at: 0, area, move: 'punchIn' })
  const stops = [wide, { ...close, to: centred(area, area, FULL_ZOOM) }]
  const steps = Array.from({ length: close.frames }, (_, i) =>
    cornerTravel(cameraAt(stops, i, close.frames), cameraAt(stops, i + 1, close.frames), stage),
  )
  return Math.max(...steps)
}

function cornerTravel(a: Camera, b: Camera, { width, height }: Size): number {
  const zoom = b.scale - a.scale
  const corners = [0, width].flatMap((x) => [0, height].map((y) => ({ x, y })))
  return Math.max(...corners.map(({ x, y }) => Math.hypot(b.x - a.x + x * zoom, b.y - a.y + y * zoom)))
}
