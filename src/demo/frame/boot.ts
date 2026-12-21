import type { MockApi } from '../mock/install'
import type { Handlers } from '../mock/router'
import type { DemoWorld } from '../mock/world'
import type { Theme } from '../stage/tokens'

export type BootOptions = {
  world: DemoWorld
  handlers?: Handlers
  /** The path the app opens at, such as `/b/board-1`. */
  route: string
  theme: Theme
  /** The name of the person using the app. */
  actor?: string
  /** More of the app's stored settings, by the keys of src/lib/storage.ts. The values are stored as JSON. */
  storage?: Readonly<Record<string, unknown>>
}

declare global {
  interface Window {
    /** In the frame's own window (app-entry.tsx). */
    __demoFrame?: {
      /** Starts the app. Resolves once it has rendered its first data. */
      boot: (options: BootOptions) => Promise<MockApi>
    }
  }
}
