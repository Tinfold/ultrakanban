import { FPS } from '../config'
import type { TimelineScene } from '../timeline'

/** Something a scene does once, when its clock reaches a frame (`useAt`). */
export type Action = { frame: number; run: () => void; done: boolean }

/** One play of a scene. A scene that plays again (a loop, a jump) is a new instance. */
export type SceneInstance = {
  key: number
  index: number
  scene: TimelineScene
  /** The frame it shows, or -1 while its clock hasn't started. */
  frame: number
  actions: Set<Action>
}

type Options = {
  scenes: TimelineScene[]
  startIndex?: number
  /** Start over at the end, instead of stopping on the last frame. */
  loop?: boolean
  /** Hold each scene before its frame 0 until its loading work is done. */
  holdForLoading?: boolean
  /** Runs an update that has to be on the page when it returns (React's `flushSync`). */
  commit?: (update: () => void) => void
  /** Called when the film starts over or jumps to another scene. */
  onRestart?: () => void
}

/** The next scene is mounted this many frames before it starts. */
const MOUNT_AHEAD = FPS

/** A frame starts this much early, so that a clock ticking once a frame never falls just short of one by rounding. */
const FRAME_TOLERANCE = 0.01

let actionFrame: number | null = null

/** The global frame of the `useAt` action that is running now, or null when none is. */
export const runningActionFrame = () => actionFrame

/**
 * Plays scenes back to back on one clock. It doesn't read the time itself: `tick(now)` is called for every animation
 * frame (by `runClock`), and adds up the time between ticks, so the clock can be held.
 */
export class Playback {
  readonly scenes: TimelineScene[]
  readonly totalFrames: number
  playing = false
  /** It stopped at the end: playing on starts over. */
  ended = false
  /** The scene that is showing and, in its last second, the next one. */
  instances: SceneInstance[]

  private options: Options
  private elapsed: number
  private lastTick: number | null = null
  private nextKey = 0
  private listeners = new Set<() => void>()
  private loading = new Set<{ owner: SceneInstance | null }>()
  private waiting = new Set<() => void>()
  private markMounted = () => {}
  private mounted = new Promise<void>((resolve) => (this.markMounted = resolve))

  constructor(options: Options) {
    this.options = options
    this.scenes = options.scenes
    const last = this.scenes[this.scenes.length - 1]
    this.totalFrames = last.startFrame + last.frames
    this.instances = [this.instance(options.startIndex ?? 0)]
    this.elapsed = this.startOf(this.current)
  }

  get current() {
    return this.instances[0]
  }

  /** The global frame that is showing. */
  get globalFrame() {
    return globalFrameOf(this.current)
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  play() {
    if (this.ended) this.jumpTo(0)
    this.playing = true
    this.publish()
  }

  pause() {
    this.playing = false
    this.publish()
  }

  toggle() {
    if (this.playing) this.pause()
    else this.play()
  }

  /** Goes to the start of a scene, and plays on from there if it was playing. */
  jumpTo(index: number) {
    this.options.onRestart?.()
    this.ended = false
    this.commit(() => {
      this.instances = [this.instance(index)]
      this.elapsed = this.startOf(this.current)
    })
  }

  /** Forgets the time since the last tick, for when there were no ticks (a hidden tab). */
  skipGap() {
    this.lastTick = null
  }

  tick(now: number) {
    const delta = this.lastTick === null ? 0 : now - this.lastTick
    this.lastTick = now
    if (!this.playing || this.isHeld()) return
    // A scene that was held starts at its frame 0, whatever time went by.
    if (this.current.frame >= 0) this.elapsed += delta

    const frame = Math.floor((this.elapsed * FPS) / 1000 + FRAME_TOLERANCE)
    while (frame >= this.current.scene.startFrame + this.current.scene.frames) {
      this.show(this.current.scene.frames - 1)
      if (this.current.index === this.scenes.length - 1) return this.finish()
      this.commit(() => {
        this.instances = [this.instances[1] ?? this.instance(this.current.index + 1)]
      })
      if (this.isHeld()) {
        this.elapsed = this.startOf(this.current)
        return
      }
    }
    this.show(frame - this.current.scene.startFrame)
  }

  /** Registers loading work of a scene, or of the whole page (`null`). The returned function ends it early. */
  addLoading(owner: SceneInstance | null, work: Promise<unknown>): () => void {
    const entry = { owner }
    this.loading.add(entry)
    const end = () => {
      if (!this.loading.delete(entry)) return
      for (const check of [...this.waiting]) check()
      this.publish()
    }
    work.catch((error) => console.error('Loading work of the demo failed', error)).finally(end)
    return end
  }

  isLoading(instance?: SceneInstance) {
    return [...this.loading].some(({ owner }) => !instance || !owner || owner === instance)
  }

  /** Tells that the first scene is on the page and has registered its loading work. */
  setMounted() {
    this.markMounted()
  }

  /** Resolves when the first scene can be shown. */
  async ready() {
    await this.mounted
    await this.until(() => !this.isLoading(this.current))
  }

  /** Resolves when no scene, the hidden next one included, has loading work pending. */
  async idle() {
    await this.mounted
    await this.until(() => !this.isLoading())
  }

  private until(condition: () => boolean) {
    return new Promise<void>((resolve) => {
      const check = () => {
        if (!condition()) return
        this.waiting.delete(check)
        resolve()
      }
      this.waiting.add(check)
      check()
    })
  }

  private instance(index: number): SceneInstance {
    return { key: this.nextKey++, index, scene: this.scenes[index], frame: -1, actions: new Set() }
  }

  private startOf(instance: SceneInstance) {
    return (instance.scene.startFrame * 1000) / FPS
  }

  private isHeld() {
    return !!this.options.holdForLoading && this.current.frame < 0 && this.isLoading(this.current)
  }

  /** Shows a frame of the current scene and runs the actions that are due by then. */
  private show(frame: number) {
    const { current } = this
    const mountNext =
      this.instances.length === 1 &&
      current.index < this.scenes.length - 1 &&
      frame >= current.scene.frames - MOUNT_AHEAD
    if (frame !== current.frame || mountNext) {
      this.commit(() => {
        current.frame = frame
        if (mountNext) this.instances = [current, this.instance(current.index + 1)]
        this.runActions(current)
      })
    }
    // What this frame or an action put on the page may have actions of its own that are due already.
    while (due(current).length > 0) this.commit(() => this.runActions(current))
  }

  private runActions(instance: SceneInstance) {
    for (const action of due(instance)) {
      action.done = true
      actionFrame = instance.scene.startFrame + action.frame
      try {
        action.run()
      } catch (error) {
        // One broken action must not stop the film.
        console.error(`An action at frame ${action.frame} of ${instance.scene.id} failed`, error)
      } finally {
        actionFrame = null
      }
    }
  }

  private finish() {
    if (this.options.loop) return this.jumpTo(0)
    this.playing = false
    this.ended = true
    this.publish()
  }

  private commit(update: () => void) {
    const run = () => {
      update()
      this.publish()
    }
    if (this.options.commit) this.options.commit(run)
    else run()
  }

  private publish() {
    for (const listener of [...this.listeners]) listener()
  }
}

/** A scene that hasn't started is at its own first frame. */
export const globalFrameOf = ({ scene, frame }: SceneInstance) => scene.startFrame + Math.max(0, frame)

/** The actions a scene's clock has reached and that haven't run, in frame order. */
const due = (instance: SceneInstance) =>
  [...instance.actions]
    .filter((action) => !action.done && action.frame <= instance.frame)
    .sort((a, b) => a.frame - b.frame)
