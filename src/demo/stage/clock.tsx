import { createContext, use, useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { CUTS, type CutId } from '../config'
import { globalFrameOf, type Action, type Playback, type SceneInstance } from './playback'

/** Drives a playback in real time. The only place in the demo that reads the time. */
export function runClock(playback: Playback): () => void {
  let request = requestAnimationFrame(function tick() {
    request = requestAnimationFrame(tick)
    playback.tick(performance.now())
  })
  const onVisibilityChange = () => playback.skipGap()
  document.addEventListener('visibilitychange', onVisibilityChange)
  return () => {
    cancelAnimationFrame(request)
    document.removeEventListener('visibilitychange', onVisibilityChange)
  }
}

export const StageContext = createContext<{ playback: Playback; cut: CutId } | null>(null)
export const SceneContext = createContext<SceneInstance | null>(null)

function useStage() {
  const stage = use(StageContext)
  if (!stage) throw new Error('This hook only works inside the demo stage')
  return stage
}

function useScene() {
  const scene = use(SceneContext)
  if (!scene) throw new Error('This hook only works inside a scene')
  return scene
}

/** The frame within the current scene, from 0. A scene that is mounted early stays at 0 until it starts. */
export function useFrame(): number {
  const { playback } = useStage()
  const scene = useScene()
  return useSyncExternalStore(playback.subscribe, () => Math.max(0, scene.frame))
}

/** The scene's length in the current cut, in frames. */
export function useSceneFrames(): number {
  return useScene().scene.frames
}

/** The scene's captions in the current cut, from the storyboard. */
export function useSceneCaptions(): string[] {
  return useScene().scene.captions
}

/** The frame within the whole film. It also works outside a scene, such as in an overlay of the stage. */
export function useGlobalFrame(): number {
  const { playback } = useStage()
  const scene = use(SceneContext)
  return useSyncExternalStore(playback.subscribe, () => (scene ? globalFrameOf(scene) : playback.globalFrame))
}

/** The cut that is playing: its id, its size in stage px and the insets of its safe area. */
export function useCut() {
  const { cut } = useStage()
  return { id: cut, ...CUTS[cut] }
}

/**
 * Runs `fn` once, when the scene's clock reaches `frame`. Actions that are due together run in frame order. One in a
 * component that is mounted later than its frame runs right away.
 */
export function useAt(frame: number, fn: () => void) {
  const scene = useScene()
  const action = useRef<Action | null>(null)
  useLayoutEffect(() => {
    action.current ??= { frame, run: fn, done: false }
    action.current.frame = frame
    action.current.run = fn
  })
  useLayoutEffect(() => {
    const added = action.current!
    scene.actions.add(added)
    return () => void scene.actions.delete(added)
  }, [scene])
}

/** One action of `useTimeline`. */
export type Step = { at: number; run: () => void }

/**
 * `useAt` for a list: runs each step's `run` once, when the scene's clock reaches its `at`. For actions made from an
 * array (a heartbeat a beat, a checklist step a second), which can't each be a hook of their own. The list may change
 * from one render to the next; a step keeps its place by its index.
 */
export function useTimeline(steps: readonly Step[]) {
  const scene = useScene()
  const actions = useRef<Action[]>([])
  useLayoutEffect(() => {
    steps.forEach(({ at, run }, i) => {
      const action = (actions.current[i] ??= { frame: at, run, done: false })
      action.frame = at
      action.run = run
      scene.actions.add(action)
    })
    for (const gone of actions.current.splice(steps.length)) scene.actions.delete(gone)
  })
  useLayoutEffect(() => {
    const added = actions.current
    return () => added.forEach((action) => scene.actions.delete(action))
  }, [scene])
}

/**
 * Registers loading work of the scene: in the preview its clock holds at frame 0 until the promise settles. Pass the
 * same promise on every render (from `useState` or `useMemo`, or made outside the component).
 */
export function useLoading(promise: Promise<unknown>) {
  const { playback } = useStage()
  const scene = useScene()
  useLayoutEffect(() => playback.addLoading(scene, promise), [playback, scene, promise])
}
