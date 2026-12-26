/** Every sound effect of the demo; README.md says what each one is for. */
export const SOUND_IDS = [
  'whoosh',
  'slide-stone',
  'slide-metal',
  'click',
  'tick',
  'pop',
  'slam',
  'hit',
  'rise',
  'success',
  'error',
  'notify',
  'type',
  'switch',
] as const
export type SoundId = (typeof SOUND_IDS)[number]
