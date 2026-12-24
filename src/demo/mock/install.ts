import type { BoardChangeEvent } from '@shared/domain'
import { type Handlers, route } from './router.ts'
import { boardIds, changedBoards, type DemoWorld } from './world.ts'

/** The parts of a window the mock API needs: the app's own, or that of the iframe it runs in. */
export interface MockWindow {
  fetch: typeof globalThis.fetch
  EventSource: new (url: string | URL) => EventTarget & { readonly readyState: number; close: () => void }
  readonly location: { readonly href: string }
}

export interface MockApi {
  getWorld: () => DemoWorld
  /** Replaces the world and tells the app that these boards changed: all of them when not said. */
  setWorld: (next: DemoWorld, changedBoardIds?: readonly string[]) => void
  /** Replaces the world with what `fn` makes of it, telling the app only about the boards that changed. Returns those. */
  update: (fn: (world: DemoWorld) => DemoWorld) => string[]
}

/** The request's method, URL and body, whichever way `fetch` was called. */
async function readRequest(...[input, init]: Parameters<typeof fetch>) {
  const request = typeof input === 'string' || input instanceof URL ? null : input
  const raw = init?.body ?? (request ? await request.clone().text() : undefined)
  let body: unknown = raw
  if (typeof raw === 'string') {
    try {
      body = raw ? JSON.parse(raw) : undefined
    } catch {
      // Not JSON: the handler gets the text.
    }
  }
  return { method: init?.method ?? request?.method ?? 'GET', body }
}

/**
 * Answers the window's calls to `/api/` from a world in memory instead of the server, and its live updates with the
 * world's changes. Call it before the app starts.
 */
export function installMockApi(
  win: MockWindow,
  { world: initial, handlers }: { world: DemoWorld; handlers?: Handlers },
): MockApi {
  let world = initial
  const sources = new Set<FakeEventSource>()
  const realFetch = win.fetch.bind(win)

  /** An `EventSource` that opens at once and gets a `change` event for each board that changes. */
  class FakeEventSource extends EventTarget {
    static readonly CONNECTING = 0
    static readonly OPEN = 1
    static readonly CLOSED = 2
    readonly CONNECTING = 0
    readonly OPEN = 1
    readonly CLOSED = 2
    readonly url: string
    readonly withCredentials = false
    readyState: 0 | 1 | 2 = 0
    onopen: ((event: Event) => unknown) | null = null
    onmessage: ((event: MessageEvent) => unknown) | null = null
    onerror: ((event: Event) => unknown) | null = null

    constructor(url: string | URL) {
      super()
      this.url = new URL(url, win.location.href).href
      sources.add(this)
      // After the caller has added its listeners.
      queueMicrotask(() => {
        if (this.readyState === this.CLOSED) return
        this.readyState = this.OPEN
        const event = new Event('open')
        this.onopen?.(event)
        this.dispatchEvent(event)
      })
    }

    close() {
      this.readyState = this.CLOSED
      sources.delete(this)
    }
  }

  const setWorld: MockApi['setWorld'] = (next, changedBoardIds = boardIds(next)) => {
    world = next
    for (const boardId of changedBoardIds) {
      const change: BoardChangeEvent = { boardId }
      const data = JSON.stringify(change)
      for (const source of sources) {
        if (source.readyState === source.OPEN) source.dispatchEvent(new MessageEvent('change', { data }))
      }
    }
  }

  win.fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url, win.location.href)
    if (!url.pathname.startsWith('/api/')) return realFetch(input, init)
    const { method, body } = await readRequest(input, init)
    const result = route(world, method, url.href, body, handlers)
    // Serialized before the app hears of a change, as the server answers with what it had then.
    const response =
      result.json === undefined
        ? new Response(null, { status: result.status })
        : new Response(JSON.stringify(result.json), {
            status: result.status,
            headers: { 'Content-Type': 'application/json' },
          })
    if (result.world !== world) setWorld(result.world, result.changedBoardIds)
    return response
  }
  win.EventSource = FakeEventSource

  return {
    getWorld: () => world,
    setWorld,
    update: (fn) => {
      const next = fn(world)
      const changed = changedBoards(world, next)
      setWorld(next, changed)
      return changed
    },
  }
}
