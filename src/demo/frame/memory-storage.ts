/** A `Storage` that lives in memory, for one frame of the demo. */
export class MemoryStorage {
  private items: Map<string, string>

  /** Starts with these values, stored as JSON the way the app stores its own (src/lib/storage.ts). */
  constructor(values: Readonly<Record<string, unknown>> = {}) {
    this.items = new Map(Object.entries(values).map(([key, value]) => [key, JSON.stringify(value)]))
  }

  get length() {
    return this.items.size
  }

  key(index: number) {
    return [...this.items.keys()][index] ?? null
  }

  getItem(key: string) {
    return this.items.get(String(key)) ?? null
  }

  setItem(key: string, value: string) {
    this.items.set(String(key), String(value))
  }

  removeItem(key: string) {
    this.items.delete(String(key))
  }

  clear() {
    this.items.clear()
  }
}
