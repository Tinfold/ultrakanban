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
