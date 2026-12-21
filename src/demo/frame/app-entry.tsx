import { createRoot } from 'react-dom/client'
import '@/app.css'
import { DEFAULT_ACTOR } from '@/lib/actor'
import { storageKeys } from '@/lib/storage'
import { installMockApi } from '../mock/install'
import './app-entry.css'
import type { BootOptions } from './boot'
import { MemoryStorage } from './memory-storage'

window.__demoFrame = { boot }

/**
 * Starts the real app in this window, on a fake backend and with a storage of its own. The app is imported last: its
 * modules may read the window they find.
 */
async function boot({ world, handlers, route, theme, actor = DEFAULT_ACTOR, storage }: BootOptions) {
  const api = installMockApi(window, { world, handlers })
  const requests = countRequests()
  // All frames are one origin and would share the browser's storage, and follow each other's changes to it.
  Object.defineProperty(window, 'localStorage', {
    value: new MemoryStorage({ ...storage, [storageKeys.theme]: theme, [storageKeys.actor]: actor }),
    configurable: true,
  })
  history.replaceState(null, '', route)
  document.documentElement.classList.toggle('dark', theme === 'dark')

  hideFocusRings()

  const [{ default: App }] = await Promise.all([
    import('@/App'),
    // The app loads its dialogs when they first open. Here they have to open on the frame they are clicked.
    import('@/components/ticket/TicketDialog'),
    import('@/components/ticket/CreateTicketDialog'),
  ])
  const root = document.getElementById('root')!
  // No StrictMode, as in the stage: everything happens once.
  createRoot(root).render(<App />)
  await settled(root, requests)
  await Promise.all(
    ['"Geist Variable"', '"Geist Mono Variable"'].map((family) => document.fonts.load(`16px ${family}`)),
  )
  await document.fonts.ready
  return api
}

const TEXT_FIELD = 'input, textarea, [contenteditable="true"]'

/**
 * A browser draws a ring around what gets the focus, unless it got it by a click. It doesn't see the clicks of a scene
 * as such, so it would ring the first button of every dialog and the trigger of every menu that closes.
 */
function hideFocusRings() {
  const { focus } = HTMLElement.prototype
  HTMLElement.prototype.focus = function (options) {
    focus.call(this, this.matches(TEXT_FIELD) ? options : { ...options, focusVisible: false })
  }
}

/** Counts the calls of `fetch` from here on, and those that are still waiting for their answer. */
function countRequests() {
  const requests = { made: 0, pending: 0 }
  const { fetch } = window
  window.fetch = async (...args) => {
    requests.made++
    requests.pending++
    try {
      return await fetch(...args)
    } finally {
      requests.pending--
    }
  }
  return requests
}

const TURN_MS = 10
const QUIET_TURNS = 3
const MAX_TURNS = 1000

/** Resolves when the app has its first answers, asks for nothing more and has stopped changing the page. */
async function settled(root: HTMLElement, requests: { made: number; pending: number }) {
  let changed = false
  const observer = new MutationObserver(() => (changed = true))
  observer.observe(document.body, { childList: true, characterData: true, subtree: true })
  try {
    for (let turn = 0, quiet = 0; quiet < QUIET_TURNS; turn++) {
      if (turn === MAX_TURNS) throw new Error(`The app at ${location.pathname} keeps loading`)
      await new Promise((resolve) => setTimeout(resolve, TURN_MS))
      const resting = !changed && requests.made > 0 && requests.pending === 0 && root.childElementCount > 0
      quiet = resting ? quiet + 1 : 0
      changed = false
    }
  } finally {
    observer.disconnect()
  }
}
