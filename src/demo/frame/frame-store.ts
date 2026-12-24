import { use, useSyncExternalStore } from 'react'
import type { MockApi } from '../mock/install'
import type { DemoWorld } from '../mock/world'
import { SceneContext } from '../stage/clock'
import type { SceneInstance } from '../stage/playback'
import * as actions from './actions'
import { project, type Camera, type Rect, type Size } from './camera'
import { describeTarget, findTarget, rectOf, type Target } from './targets'

type App = { window: actions.FrameWindow; api: MockApi }

const sameCamera = (a: Camera | null, b: Camera | null) => a?.x === b?.x && a?.y === b?.y && a?.scale === b?.scale

/**
 * What the parts of a scene share about one of its frames: `AppFrame` fills it in, `useCamera` and `useFrameHandle`
 * read it. Its listeners are called when the app has started, and when a rectangle that was read may be out of date.
 */
export class FrameStore {
  readonly id: string
  size: Size | null = null
  app: App | null = null
  version = 0

  private observer: MutationObserver | null = null
  private camera: Camera | null = null
  /** The cameras `rect` was answered with since the last one was set. */
  private reads: (Camera | null)[] = []
  private hovered: Element | null = null
  private listeners = new Set<() => void>()

  constructor(id: string) {
    this.id = id
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  mount(size: Size) {
    if (this.size) throw new Error(`The scene has two AppFrames with the id "${this.id}"`)
    this.size = size
    this.changed()
    return () => {
      this.observer?.disconnect()
      this.size = null
      this.app = null
      this.camera = null
    }
  }

  start(app: App) {
    this.app = app
    // The app draws new data on its own time, between two frames of the clock: what follows it moves along at once.
    this.observer = new MutationObserver(() => this.changed())
    this.observer.observe(app.window.document, {
      attributes: true,
      childList: true,
      characterData: true,
      subtree: true,
    })
    this.changed()
  }

  /**
   * Called before the browser paints. What asked for a rectangle while rendering this frame may have got it under the
   * camera of the last one: it renders again.
   */
  setCamera(camera: Camera) {
    const stale = this.reads.some((read) => !sameCamera(read, camera))
    this.camera = camera
    this.reads = []
    if (stale) this.changed()
  }

  private changed() {
    this.version++
    for (const listener of [...this.listeners]) listener()
  }

  private find(target: Target) {
    return this.app && findTarget(this.app.window.document, target, this.app.api.getWorld())
  }

  /** Runs an action on an element of the app. Throws when there is none: the stage logs it, and the film goes on. */
  private act(target: Target, action: (win: actions.FrameWindow, element: Element) => void) {
    const { window } = this.running()
    const element = this.find(target)
    if (!element) throw new Error(`The app in the frame "${this.id}" has no ${describeTarget(target)}`)
    action(window, element)
  }

  private running(): App {
    if (!this.app) throw new Error(`The app in the frame "${this.id}" hasn't started`)
    return this.app
  }

  private hoverOver = (win: actions.FrameWindow, element: Element) => {
    actions.hover(win, element, this.hovered)
    this.hovered = element
  }

  readonly handle = {
    /** Where an element is on the stage, or null while the app doesn't have it. Exact only without a tilt. */
    rect: (target: Target): Rect | null => {
      this.reads.push(this.camera)
      const rect = this.handle.rectInFrame(target)
      return rect && this.camera && project(this.camera, rect)
    },
    /** Where an element is in the frame, in the frame's own px, for camera maths. */
    rectInFrame: (target: Target): Rect | null => {
      const element = this.find(target)
      return element && rectOf(element)
    },
    click: (target: Target) =>
      this.act(target, (win, element) => {
        this.hoverOver(win, element)
        actions.click(win, element)
      }),
    /** Moves the mouse onto an element. The app's CSS `:hover` styles don't follow: they only know the real mouse. */
    hover: (target: Target) => this.act(target, this.hoverOver),
    /** Fills a text field with the first `charsSoFar` characters of a text, or all of it. */
    type: (target: Target, text: string, charsSoFar = text.length) =>
      this.act(target, (win, element) => actions.type(win, element, text.slice(0, charsSoFar))),
    /** Presses a key where the focus is, such as `c`, `/`, `Escape` or `ArrowRight`. */
    press: (key: string, modifiers?: actions.Modifiers) => actions.press(this.running().window, key, modifiers),
    navigate: (path: string) => actions.navigate(this.running().window, path),
    /** Brings an element to the middle of what it scrolls in, or scrolls the page down to `y` px. */
    scrollTo: (to: Target | number) => {
      if (typeof to === 'number') actions.scrollToTop(this.running().window, to)
      else this.act(to, actions.scrollToElement)
    },
    /** Changes the world, which reaches the app as a live update. */
    update: (fn: (world: DemoWorld) => DemoWorld) => void this.running().api.update(fn),
  }
}

/** The next scene is mounted while the current one plays, so each has its own frames. */
const scenes = new WeakMap<SceneInstance, Map<string, FrameStore>>()

export function useFrameStore(id: string): FrameStore {
  const scene = use(SceneContext)
  if (!scene) throw new Error('An AppFrame and its hooks only work inside a scene')
  const stores = scenes.get(scene) ?? new Map<string, FrameStore>()
  scenes.set(scene, stores)
  const store = stores.get(id) ?? new FrameStore(id)
  stores.set(id, store)
  useSyncExternalStore(store.subscribe, () => store.version)
  return store
}
