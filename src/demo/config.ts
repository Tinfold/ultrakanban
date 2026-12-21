export const FPS = 30
export const BPM = 120

/** The music's grid: a beat is 15 frames, a bar of four beats is 60 (2 seconds). */
export const BEAT_FRAMES = (FPS * 60) / BPM
export const BEATS_PER_BAR = 4
export const BAR_FRAMES = BEAT_FRAMES * BEATS_PER_BAR

/** The product's address, https://ultrakanban.dev. This is the only place it is written. */
export const SITE = 'ultrakanban.dev'

/**
 * The two cuts. `safe` is where text may stand: the title-safe area of a 16:9 video, and what the Shorts and Reels
 * interface leaves free of a 9:16 one. Pictures may run under it.
 */
export const CUTS = {
  long: { width: 1920, height: 1080, safe: { top: 54, bottom: 54, left: 96, right: 96 } },
  short: { width: 1080, height: 1920, safe: { top: 250, bottom: 440, left: 60, right: 150 } },
} as const
export type CutId = keyof typeof CUTS
