import type { CSSProperties } from 'react'
import { space } from '../stage/tokens'

/** Positions are in stage px. */
export type Point = { x: number; y: number }
export type Rect = { x: number; y: number; width: number; height: number }
type Cut = { width: number; height: number; safe: { top: number; right: number; bottom: number; left: number } }

export const centerOf = (target: Point | Rect): Point =>
  'width' in target ? { x: target.x + target.width / 2, y: target.y + target.height / 2 } : target

/** A rectangle made larger on every side. */
export const grow = ({ x, y, width, height }: Rect, by: number): Rect => ({
  x: x - by,
  y: y - by,
  width: width + 2 * by,
  height: height + 2 * by,
})

export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

/** The safe area as a rectangle. */
export const safeRect = ({ width, height, safe }: Cut): Rect => ({
  x: safe.left,
  y: safe.top,
  width: width - safe.left - safe.right,
  height: height - safe.top - safe.bottom,
})

/**
 * Where centred type stands: the widest part of the safe area that is centred on the stage (the short cut's safe area
 * isn't), with room for an overshoot or a shake.
 */
export function titleRect(cut: Cut): Rect {
  const side = Math.max(cut.safe.left, cut.safe.right)
  return grow({ ...safeRect(cut), x: side, width: cut.width - 2 * side }, -space(2))
}

export const insetStyle = ({ x, y, width, height }: Rect): CSSProperties => ({
  position: 'absolute',
  left: Math.round(x),
  top: Math.round(y),
  width: Math.round(width),
  height: Math.round(height),
})

/**
 * Puts a box of unknown size at a point and keeps it within `bounds`. `align` is the part of the box that stands on
 * the point: 0 its left or top edge, 0.5 its centre, 1 its right or bottom edge. The browser does it from the box's own
 * size, so nothing has to be measured. It uses `translate`, which leaves `transform` free for motion.
 */
export function placeBox(point: Point, bounds: Rect, align: Point = { x: 0.5, y: 0.5 }): CSSProperties {
  const along = (at: number, part: number, min: number, length: number) =>
    `round(clamp(${min - at}px, ${-part * 100}%, calc(${min + length - at}px - 100%)), 1px)`
  const x = Math.round(point.x)
  const y = Math.round(point.y)
  return {
    position: 'absolute',
    left: x,
    top: y,
    width: 'max-content',
    maxWidth: bounds.width,
    translate: `${along(x, align.x, bounds.x, bounds.width)} ${along(y, align.y, bounds.y, bounds.height)}`,
  }
}

export type Side = 'right' | 'left' | 'top' | 'bottom'

/**
 * The side of a rectangle where a label has room, and its leader: `start` is on the rectangle's edge, `end` at the
 * label. Takes the first side that has room, or the roomiest one when none has.
 */
export function placeCallout(rect: Rect, label: { width: number; height: number }, bounds: Rect, side?: Side) {
  const leader = space(8)
  const center = centerOf(rect)
  const room: Record<Side, number> = {
    right: bounds.x + bounds.width - (rect.x + rect.width) - leader - label.width,
    left: rect.x - bounds.x - leader - label.width,
    top: rect.y - bounds.y - leader - label.height,
    bottom: bounds.y + bounds.height - (rect.y + rect.height) - leader - label.height,
  }
  const sides: Side[] = ['right', 'left', 'top', 'bottom']
  const chosen = side ?? sides.find((s) => room[s] >= 0) ?? sides.reduce((best, s) => (room[s] > room[best] ? s : best))
  // The line stays in the safe area, too, also when the rectangle's centre is outside it.
  const within = ({ x, y }: Point): Point => ({
    x: Math.round(clamp(x, bounds.x + space(2), bounds.x + bounds.width - space(2))),
    y: Math.round(clamp(y, bounds.y + space(2), bounds.y + bounds.height - space(2))),
  })
  const edge: Record<Side, Point> = {
    right: { x: rect.x + rect.width, y: center.y },
    left: { x: rect.x, y: center.y },
    top: { x: center.x, y: rect.y },
    bottom: { x: center.x, y: rect.y + rect.height },
  }
  const away: Record<Side, Point> = {
    right: { x: leader, y: 0 },
    left: { x: -leader, y: 0 },
    top: { x: 0, y: -leader },
    bottom: { x: 0, y: leader },
  }
  const start = within(edge[chosen])
  return { side: chosen, start, end: within({ x: start.x + away[chosen].x, y: start.y + away[chosen].y }) }
}
