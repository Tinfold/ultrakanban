import { useAt } from '../stage/clock'
import { playSound } from './cue-log'
import type { SoundId } from './ids'

export { clearCues, cueLog, onCue, playSound, type Cue } from './cue-log'

/** Plays a sound when the scene's clock reaches a frame. */
export function useSound(frame: number, id: SoundId, options?: { gain?: number }) {
  useAt(frame, () => playSound(id, options))
}
