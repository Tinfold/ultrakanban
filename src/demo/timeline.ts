import type { CutId } from './config'
import { seconds } from './stage/motion'
import { STORYBOARD } from './storyboard'

/** One scene of the film being played, placed on its timeline. */
export type TimelineScene = { id: string; title: string; captions: string[]; startFrame: number; frames: number }

/** The storyboard's scenes in a cut, back to back. */
export function cutTimeline(cut: CutId): TimelineScene[] {
  let startFrame = 0
  return STORYBOARD.flatMap(({ id, title, long, short }) => {
    if (cut === 'short' && !short) return []
    const captions = cut === 'short' ? [short!.caption] : long.captions
    const frames = seconds(cut === 'short' ? short!.seconds : long.seconds)
    const scene = { id, title, captions, startFrame, frames }
    startFrame += frames
    return [scene]
  })
}

/** The index of the scene that contains a frame; the first or last one for a frame outside the film. */
export function sceneIndexAt(scenes: TimelineScene[], frame: number): number {
  const index = scenes.findIndex((scene) => frame < scene.startFrame + scene.frames)
  return index === -1 ? scenes.length - 1 : index
}
