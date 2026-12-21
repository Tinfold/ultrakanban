import { playSound } from '../audio/cues'
import type { SoundId } from '../audio/ids'
import { useAt } from '../stage/clock'

/** The `sound` prop of every component that has one: another sound, or false for none. */
export type SoundProp = { sound?: SoundId | false }

/** Records a component's cue. It is an element, so that a component can have none, one or many. */
export function SoundAt({ frame, sound, gain }: { frame: number; sound: SoundId | false; gain?: number }) {
  useAt(Math.max(0, frame), () => {
    if (sound) playSound(sound, { gain })
  })
  return null
}
