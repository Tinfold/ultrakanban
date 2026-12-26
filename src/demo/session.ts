import { flushSync } from 'react-dom'
import { clearCues, cueLog, type Cue } from './audio/cues'
import { CUTS, FPS, type CutId } from './config'
import { singleSceneTimeline } from './scenes'
import { Playback } from './stage/playback'
import { seconds } from './stage/motion'
import { cutTimeline, sceneIndexAt, type TimelineScene } from './timeline'

/** What scripts use to drive the page (README.md). */
type DemoHandle = {
  cut: CutId
  width: number
  height: number
  fps: number
  totalFrames: number
  scenes: { id: string; title: string; startFrame: number; frames: number }[]
  ready: Promise<void>
  idle(): Promise<void>
  start(): void
  skipGap(): void
  cues(): Cue[]
}

declare global {
  interface Window {
    __demo?: DemoHandle
  }
}

export type Params = {
  cut: CutId
  scene: string | null
  seconds: number
  guides: boolean
  render: boolean
  music: boolean
}

export function readParams(search: string): Params {
  const params = new URLSearchParams(search)
  return {
    cut: params.get('cut') === 'short' ? 'short' : 'long',
    scene: params.get('scene'),
    seconds: Number(params.get('t')) || 0,
    guides: params.get('guides') === '1',
    render: params.get('render') === '1',
    // One scene in a loop has no music, unless it is asked for.
    music: !params.get('scene') || params.get('music') === '1',
  }
}

/** One film on the page: a cut, or one scene of it, and its playback. */
export type Session = { cut: CutId; playback: Playback }

/** Sets up the film the parameters ask for and `window.__demo` with it; null when the cut has no such scene. */
export function createSession({ cut, scene, seconds: start, render }: Params): Session | null {
  const scenes: TimelineScene[] | undefined = scene ? singleSceneTimeline(scene, cut) : cutTimeline(cut)
  clearCues()
  if (!scenes) {
    delete window.__demo
    return null
  }
  const playback = new Playback({
    scenes,
    startIndex: scene ? 0 : sceneIndexAt(scenes, seconds(start)),
    loop: !!scene && !render,
    holdForLoading: !render,
    commit: flushSync,
    onRestart: clearCues,
  })
  playback.addLoading(null, loadFonts())
  const { width, height } = CUTS[cut]
  window.__demo = {
    cut,
    width,
    height,
    fps: FPS,
    totalFrames: playback.totalFrames,
    scenes: scenes.map(({ id, title, startFrame, frames }) => ({ id, title, startFrame, frames })),
    ready: playback.ready(),
    idle: () => playback.idle(),
    start: () => playback.play(),
    skipGap: () => playback.skipGap(),
    cues: cueLog,
  }
  if (!render) playback.play()
  return { cut, playback }
}

/** A font is only loaded once text uses it, so ask for both: a later scene may be the first to use one. */
async function loadFonts() {
  await Promise.all(
    ['"Geist Variable"', '"Geist Mono Variable"'].map((family) => document.fonts.load(`16px ${family}`)),
  )
  await document.fonts.ready
}
