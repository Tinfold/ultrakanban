/*
 * The app reads the setup and the agents' switch only by polling every 30 seconds, as with the real server (see
 * `mock/README.md`): a world update alone doesn't reach them, and a scene can't wait for the poll. This asks the app to
 * read them again at once, as its poll does, with the app's own query client; found from the React tree of the frame,
 * because the app doesn't export it. Work-around for a later ticket (a way to make the app read the setup again).
 */

type Fiber = { child: Fiber | null; sibling: Fiber | null; memoizedProps: unknown }
type QueryClient = { invalidateQueries: (filters: { queryKey: readonly string[] }) => Promise<void> }

const isClient = (value: unknown): value is QueryClient =>
  typeof (value as QueryClient | null)?.invalidateQueries === 'function'

function queryClientOf(root: Element): QueryClient | null {
  const key = Object.keys(root).find((name) => name.startsWith('__reactContainer$'))
  if (!key) return null
  const stack = [(root as unknown as Record<string, Fiber>)[key]]
  for (let fiber = stack.pop(); fiber; fiber = stack.pop()) {
    const client = (fiber.memoizedProps as { client?: unknown } | null)?.client
    if (isClient(client)) return client
    if (fiber.sibling) stack.push(fiber.sibling)
    if (fiber.child) stack.push(fiber.child)
  }
  return null
}

/** Makes the app read the setup and the agents' services again. Call it right after the world changed. */
export function readSetupAgain(frameId: string) {
  const iframe = document.querySelector<HTMLIFrameElement>(`[data-app-frame="${frameId}"] iframe`)
  const root = iframe?.contentDocument?.getElementById('root')
  const client = root && queryClientOf(root)
  if (!client) {
    console.error(`20-setup: no query client in the frame "${frameId}"`)
    return
  }
  void client.invalidateQueries({ queryKey: ['setup'] })
  void client.invalidateQueries({ queryKey: ['agent-services'] })
}
