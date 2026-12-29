/** The sizes and scroll positions of the full-size diagram view. A scale of 1 is the diagram's natural size. */

/** The space in px kept around the diagram. */
export const VIEW_PADDING = 12

const MAX_SCALE = 8
/** How far a small diagram is enlarged to fill the view. */
const MAX_FIT_SCALE = 2
/** How far out it zooms, unless fitting the diagram takes more. */
const MIN_SCALE = 0.25

export interface Size {
  width: number
  height: number
}

/** The scale at which the whole diagram shows in the view. */
export function fitScale(view: Size, diagram: Size): number {
  const across = (view.width - 2 * VIEW_PADDING) / diagram.width
  const down = (view.height - 2 * VIEW_PADDING) / diagram.height
  return Math.max(Math.min(across, down, MAX_FIT_SCALE), 0.01)
}

/** `scale` within what the view zooms to, for a diagram fitted at `fit`. */
export function clampScale(scale: number, fit: number): number {
  return Math.min(Math.max(scale, Math.min(fit, MIN_SCALE)), MAX_SCALE)
}

/** Where the diagram starts in what the view scrolls: centred while it is smaller than the view. */
const start = (view: number, length: number) => Math.max((view - length) / 2, VIEW_PADDING)

/**
 * The scroll position along one axis that keeps the point of the diagram at `anchor` (px from the view's edge) where it
 * is, as the diagram goes from one scale to another. `length` is the diagram's natural width or height, and `view` the
 * view's before and after, which a scrollbar can change.
 */
export function zoomedScroll({
  scroll,
  anchor,
  length,
  from,
  to,
}: {
  scroll: number
  anchor: number
  length: number
  from: { scale: number; view: number }
  to: { scale: number; view: number }
}): number {
  const point = (scroll + anchor - start(from.view, length * from.scale)) / from.scale
  return point * to.scale + start(to.view, length * to.scale) - anchor
}

/** How much a turn of the wheel zooms. Trackpads send a pinch as many small turns, a mouse wheel few large ones. */
export function wheelZoom(deltaY: number, deltaMode: number): number {
  const pixels = deltaMode === 0 ? deltaY : deltaY * 16
  return Math.exp(-Math.min(Math.max(pixels, -25), 25) / 100)
}
