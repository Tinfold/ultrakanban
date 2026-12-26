import { useFrame } from '../stage/clock'
import { useFrameStore } from './frame-store'

/**
 * The app in the `AppFrame` with this id: where its elements are, and what a person can do to them. The component
 * renders on every frame of the clock, so a rectangle read while rendering follows the camera and the app.
 */
export function useFrameHandle(id: string) {
  useFrame()
  return useFrameStore(id).handle
}

/**
 * How many frames after an action the app has drawn its result: an `update`, a click or a key press made in a `useAt`
 * shows on the next frame. Make it this much before the beat its result lands on, and play its sound on the beat.
 */
export const APP_LAG = 1
