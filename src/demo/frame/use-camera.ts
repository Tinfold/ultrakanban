import { useState } from 'react'
import { useCut, useFrame, useSceneFrames } from '../stage/clock'
import { around, blurAt, cameraAt, nextStop, type Camera, type MoveName, type Rect, type Stop } from './camera'
import { useFrameStore } from './frame-store'
import { describeTarget, type Target } from './targets'

export type Shot = {
  /** The frame of the scene the move starts. */
  at: number
  /**
   * The whole frame, an element of the app, several (the rectangle around them all), or a rectangle of the frame.
   * `null` is a rectangle that isn't known yet, such as one worked out from the app before it has started: the camera
   * waits for it, as it does for a target the app doesn't have.
   */
  to: 'wide' | Target | readonly Target[] | Rect | null
  /** By default a punch-in when the shot is closer than the last one, a pull-back when it is wider, else a glide. */
  move?: MoveName
  /** The length of the move, when its usual one doesn't do. */
  frames?: number
  /** `false` parks the camera until the next move. */
  push?: boolean
  /** Where on the stage the target goes; the cut's safe area by default. */
  area?: Rect
  padding?: number
  maxScale?: number
}

/** The current cut's stage less its safe area's insets: where cameras put their target by default. */
export function useSafeArea(): Rect {
  const { width, height, safe } = useCut()
  return {
    x: safe.left,
    y: safe.top,
    width: width - safe.left - safe.right,
    height: height - safe.top - safe.bottom,
  }
}

/** Until the frame's size is known, which is before anything is painted. */
const NOWHERE: Camera = { x: 0, y: 0, scale: 1 }

/**
 * The camera of the `AppFrame` with this id for the current frame, from the scene's shots in the order of their `at`.
 * The first shot is where the camera starts. A shot's target is measured once, on the frame its move starts.
 */
export function useCamera(id: string, shots: readonly Shot[]): Camera {
  const store = useFrameStore(id)
  const frame = useFrame()
  const sceneFrames = useSceneFrames()
  const stage = useCut()
  const safeArea = useSafeArea()
  const [track] = useState(() => new ShotTrack())

  const { size } = store
  if (!size) return NOWHERE
  const wide = { x: 0, y: 0, ...size }
  track.follow(shots, frame, safeArea, (to) => {
    if (to === null) return null
    if (to === 'wide') return wide
    if (Array.isArray(to)) return around(to.map((target: Target) => store.handle.rectInFrame(target)))
    return typeof to === 'object' && 'width' in to ? (to as Rect) : store.handle.rectInFrame(to as Target)
  })

  const { stops } = track
  if (stops.length === 0) return NOWHERE
  // A shot that waits for its target leaves the camera on the last one.
  const until = Math.max(shots[track.next]?.at ?? sceneFrames, stops[stops.length - 1].at)
  return { ...cameraAt(stops, frame, until), blur: blurAt(stops, frame, until, { size, stage }) }
}

/** The shots that have started, with their targets measured. */
class ShotTrack {
  readonly stops: Stop[] = []
  /** The shot that starts next. */
  next = 0
  /** Whether its target was missing when it was due: the shot then starts on the frame it turns up. */
  private late = false

  follow(shots: readonly Shot[], frame: number, area: Rect, measure: (to: Shot['to']) => Rect | null) {
    // The first shot is where the camera starts, whenever it says.
    for (; this.next < shots.length && (this.next === 0 || shots[this.next].at <= frame); this.next++) {
      const { to, ...options } = shots[this.next]
      const rect = measure(to)
      if (rect) {
        this.stops.push(nextStop(this.stops, rect, { area, ...options, at: this.late ? frame : options.at }))
      } else {
        if (!this.late && this.next > 0) {
          const what =
            to === null
              ? 'a rectangle'
              : Array.isArray(to)
                ? to.map((target: Target) => describeTarget(target)).join(', ')
                : describeTarget(to as Target)
          console.warn(`The camera waits for ${what}, due at frame ${options.at}`)
        }
        this.late = true
        const following = shots[this.next + 1]
        if (!following || following.at > frame) return
      }
      this.late = false
    }
  }
}
