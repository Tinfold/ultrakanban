import { runningActionFrame } from '../stage/playback'
import type { SoundId } from './ids'

/** A sound and the frame of the whole film it starts at. `gain` is from 0 to 1. */
export type Cue = { frame: number; id: SoundId; gain: number }

let log: Cue[] = []
const listeners = new Set<(cue: Cue) => void>()

/** Plays a sound from inside a `useAt` callback, at that callback's frame. */
export function playSound(id: SoundId, { gain = 1 }: { gain?: number } = {}) {
  const frame = runningActionFrame()
  if (frame === null) throw new Error(`playSound('${id}') only works inside a useAt callback, before any await`)
  const cue = { frame, id, gain: Math.min(1, Math.max(0, gain)) }
  log.push(cue)
  for (const listener of [...listeners]) listener(cue)
}

/** Calls the listener for every cue as it happens, until the returned function is called. */
export function onCue(listener: (cue: Cue) => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** The cues since the film last started over or jumped. */
export const cueLog = (): Cue[] => [...log]

export function clearCues() {
  log = []
}
