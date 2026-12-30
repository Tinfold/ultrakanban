const listeners = new Set<() => void>()

export function readRaw(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

export function parseStored<T>(raw: string | null, fallback: T): T {
  try {
    return raw === null ? fallback : (JSON.parse(raw) as T)
  } catch {
    return fallback
  }
}

export const readStored = <T>(key: string, fallback: T) => parseStored(readRaw(key), fallback)

export function writeStored<T>(key: string, value: T) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Storage unavailable (private mode, quota): keep working in-memory only.
  }
  listeners.forEach((listener) => listener())
}

export function subscribeStorage(listener: () => void) {
  listeners.add(listener)
  window.addEventListener('storage', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', listener)
  }
}

export const storageKeys = {
  actor: 'ultrakanban:actor',
  /** The model and effort a new ask starts with: the last ones used. */
  askDefaults: 'ultrakanban:ask-defaults',
  /** Whether the board's archived lane is folded to a strip. */
  archivedLaneFolded: (boardId: string) => `ultrakanban:archived-lane-folded:${boardId}`,
  /** Labels of the series a chart's legend turned off. */
  chartHidden: (chart: string) => `ultrakanban:chart-hidden:${chart}`,
  lastBoard: 'ultrakanban:last-board',
  mergeMethod: 'ultrakanban:merge-method',
  overviewIdleAgents: 'ultrakanban:overview-idle-agents',
  overviewRange: 'ultrakanban:overview-range',
  /** Whether the board's plans lane is folded to a strip. */
  plansLaneFolded: (boardId: string) => `ultrakanban:plans-lane-folded:${boardId}`,
  /** The settings a new plan starts with: the last ones used. */
  planDefaults: 'ultrakanban:plan-defaults',
  theme: 'ultrakanban:theme',
  view: (boardId: string) => `ultrakanban:view:${boardId}`,
}
