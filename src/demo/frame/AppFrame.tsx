import { useLayoutEffect, useState } from 'react'
import { FPS } from '../config'
import { useFrame, useLoading } from '../stage/clock'
import { color, hairline, radius, shadow } from '../stage/tokens'
import type { BootOptions } from './boot'
import type { Camera } from './camera'
import { scrollToElement } from './actions'
import { useFrameStore } from './frame-store'
import { describeTarget, findTarget, type Target } from './targets'

const APP_PAGE = `${import.meta.env.BASE_URL}demo-app.html`

/** How far the eye is from the stage when the frame is tilted, in stage px. */
const PERSPECTIVE = 2400

type AppFrameProps = Omit<BootOptions, 'theme'> & {
  /** Its name within the scene, for `useCamera` and `useFrameHandle`. */
  id: string
  /** The size of the app's viewport in CSS px, such as `PHONE` or `DESKTOP`. */
  width: number
  height: number
  /** Where it stands on the stage: from `useCamera` or `cameraOn`. */
  camera: Camera
  /** Turns it in 3D, in degrees. `rect()` is only right at 0. */
  tilt?: { x: number; y: number }
  theme?: BootOptions['theme']
  /**
   * Brings this element to the middle of what it scrolls in before the app counts as started, as `scrollTo` of the
   * frame's handle does: frame 0 and the camera's first shot have the board scrolled sideways to a column.
   */
  scrollTo?: Target
}

/**
 * The real app on mock data, as a pane on the stage. It is a page of its own in an iframe, so its layout follows the
 * pane's size, and its dialogs and menus stay inside. What it starts with (`world`, `route`, `theme`, …) is read once.
 */
export function AppFrame({ id, width, height, camera, tilt, theme = 'dark', scrollTo, ...options }: AppFrameProps) {
  const store = useFrameStore(id)
  const [loading] = useState(deferred)
  useLoading(loading.promise)

  useLayoutEffect(() => store.mount({ width, height }), [store, width, height])
  useLayoutEffect(() => store.setCamera(camera))
  useAnimationsOnClock(store.app?.window.document)

  const start = async (iframe: HTMLIFrameElement) => {
    const window = iframe.contentDocument?.defaultView
    if (!window?.__demoFrame) throw new Error(`The frame "${id}" couldn't load ${APP_PAGE}`)
    const api = await window.__demoFrame.boot({ theme, ...options })
    passOnKeys(window)
    if (scrollTo) {
      const element = findTarget(window.document, scrollTo, api.getWorld())
      if (!element) throw new Error(`The app in the frame "${id}" has no ${describeTarget(scrollTo)} to scroll to`)
      scrollToElement(window, element)
    }
    // Not when the scene has gone on without it.
    if (iframe.isConnected) store.start({ window, api })
  }

  const { x, y, scale, blur } = camera
  const centre = { x: width / 2, y: height / 2 }
  const tilted = !!tilt && (tilt.x !== 0 || tilt.y !== 0)
  // Nothing 3D while it isn't tilted, and no `will-change`: the browser would enlarge a picture of the app instead of
  // drawing it at the camera's scale.
  const turn = tilted
    ? ` translate(${centre.x}px, ${centre.y}px) rotateX(${tilt.x}deg) rotateY(${tilt.y}deg) translate(${-centre.x}px, ${-centre.y}px)`
    : ''

  return (
    <div
      data-app-frame={id}
      data-camera-scale={scale}
      style={{
        position: 'absolute',
        inset: 0,
        pointerEvents: 'none',
        filter: blur ? `blur(${blur}px)` : 'none',
        ...(tilted && {
          perspective: PERSPECTIVE,
          perspectiveOrigin: `${x + centre.x * scale}px ${y + centre.y * scale}px`,
        }),
      }}
    >
      <div
        style={{
          position: 'absolute',
          width,
          height,
          transform: `translate(${x}px, ${y}px) scale(${scale})${turn}`,
          transformOrigin: '0 0',
          borderRadius: radius.md,
          overflow: 'clip',
          background: color.background[theme],
          boxShadow: shadow.window[theme],
        }}
      >
        <iframe
          title={id}
          src={APP_PAGE}
          tabIndex={-1}
          onLoad={(event) => void start(event.currentTarget).then(loading.resolve, loading.reject)}
          // Laid out but not shown until the app is there.
          style={{ display: 'block', width, height, border: 0, opacity: store.app ? 1 : 0 }}
        />
        <div style={{ position: 'absolute', inset: 0, borderRadius: 'inherit', border: hairline[theme] }} />
      </div>
    </div>
  )
}

/**
 * Puts the app's own CSS animations and transitions on the scene's clock. A dialog or a menu fades and zooms in over
 * 100 ms of the browser's time, which is a different number of frames in every render. Each animation is paused and set
 * to the time since the frame it first appeared on, so it takes the same frames every time. What is already there when
 * the scene starts (a dialog its route opens while the scene is mounted early) is shown as it ends: frame 0 is a clean
 * picture, not one half-way into a fade.
 */
function useAnimationsOnClock(document: Document | undefined) {
  const frame = useFrame()
  const [firstSeen] = useState(() => new WeakMap<Animation, number>())
  useLayoutEffect(() => {
    for (const animation of document?.getAnimations() ?? []) {
      if (!firstSeen.has(animation)) firstSeen.set(animation, frame === 0 ? -FPS : frame)
      animation.pause()
      animation.currentTime = ((frame - firstSeen.get(animation)!) * 1000) / FPS
    }
  })
}

function deferred() {
  let resolve!: () => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<void>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}

/** Once an action has put the focus into the app, the preview's keys arrive there: they go to the stage instead. */
function passOnKeys(frame: Window) {
  frame.addEventListener(
    'keydown',
    (event) => {
      // The scene's own key presses are for the app.
      if (!event.isTrusted) return
      event.stopImmediatePropagation()
      if (event.ctrlKey || event.metaKey || event.altKey) return
      event.preventDefault()
      const { key, code, repeat } = event
      window.dispatchEvent(new KeyboardEvent('keydown', { key, code, repeat, cancelable: true }))
    },
    true,
  )
}
