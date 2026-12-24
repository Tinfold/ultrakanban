import type { ComponentType } from 'react'
import type { CutId } from './config'
import { bars, seconds } from './stage/motion'
import { cutTimeline, type TimelineScene } from './timeline'

type SceneModule = {
  default: ComponentType
  /** An extra scene's length (the storyboard has the others'). */
  seconds?: number
}

const modules = import.meta.glob<SceneModule>('./scenes/*/{long,short}.tsx', { eager: true })

const isExtra = (id: string) => id.startsWith('_')

function sceneModule(id: string, cut: CutId): SceneModule | undefined {
  const own = modules[`./scenes/${id}/${cut}.tsx`]
  // An extra scene may have one file for both cuts.
  return own ?? (isExtra(id) ? modules[`./scenes/${id}/${cut === 'long' ? 'short' : 'long'}.tsx`] : undefined)
}

/** The scene's component in a cut, or undefined when it hasn't been made yet. */
export const sceneComponent = (id: string, cut: CutId) => sceneModule(id, cut)?.default

/** The ids of the scenes in src/demo/scenes that aren't part of the film. */
export const extraSceneIds = [...new Set(Object.keys(modules).map((path) => path.split('/')[2]))].filter(isExtra)

/** The timeline of one scene on its own, or undefined when the cut has no such scene. */
export function singleSceneTimeline(id: string, cut: CutId): TimelineScene[] | undefined {
  const row = cutTimeline(cut).find((scene) => scene.id === id)
  if (row) return [{ ...row, startFrame: 0 }]
  const extra = isExtra(id) && sceneModule(id, cut)
  if (!extra) return undefined
  const frames = extra.seconds ? seconds(extra.seconds) : bars(4)
  return [{ id, title: id, captions: [], startFrame: 0, frames }]
}
