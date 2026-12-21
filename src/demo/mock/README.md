# The demo's fake backend

The app talks to its server in two places: `fetch('/api/…')` in `src/lib/api.ts` and the `EventSource` in
`src/hooks/use-live-updates.ts`. `installMockApi` replaces both in a window, so the real app renders a _world_ kept in
memory and updates live when the world changes.

| File          | What it has                                                                   |
| ------------- | ----------------------------------------------------------------------------- |
| `world.ts`    | `DemoWorld`, `createWorld`, `withBoard`, and which boards a change is about   |
| `builders.ts` | Builders for everything in a world, with defaults                             |
| `router.ts`   | `route`: answers one API call from a world. Pure, without the DOM             |
| `empty.ts`    | What the router answers for the parts a world leaves out                      |
| `install.ts`  | `installMockApi`: puts the router behind a window's `fetch` and `EventSource` |

## The world

`DemoWorld` has the app's data as the API answers it, typed with `@shared/domain`: lists and details by board, ticket,
column or plan id, and the overview, usage, setup and agents once. Only `boards` is required. Any other slice can be left
out and gets a valid empty answer (an empty list, `null` for a live run, everything set up), so a page renders without
fixtures for all of it. An id that isn't in the world is a 404, as on the server.

## Building one

```ts
import { ago, agentRun, boardDetail, commentEntry, liveRun } from './builders.ts'
import { createWorld } from './world.ts'

const shop = boardDetail({
  board: { name: 'Shop' },
  epics: ['Checkout'],
  tickets: [
    { title: 'Add Apple Pay', column: 'In Progress', tags: ['feature'], epic: 'Checkout', run: agentRun() },
    { title: 'Fix rounding', column: 'Todo', tags: ['bug'], priority: 'high' },
  ],
})
const [applePay] = shop.tickets

const world = createWorld([shop], {
  activity: {
    [applePay.id]: [commentEntry({ ticketId: applePay.id, body: 'On it.', createdAt: ago({ minutes: 3 }) })],
  },
  liveRuns: { [applePay.id]: liveRun() },
})
```

- Every builder returns a complete object and takes overrides. Don't cast around a missing field: `npm run typecheck`
  failing here when the API's types change is the point.
- `boardDetail` names columns, tags and epics rather than needing their ids, and works out ids, numbers, positions and
  counts. Tickets keep the order they are given in. Without `columns`, it has Backlog, Todo, In Progress, Review, Done
  and Cancelled. `commentCount` and `attachmentCount` aren't derived: set them to match the ticket's activity.
- Ids count up per kind (`ticket-1`, `ticket-2`). `resetIds()` starts over, to build the same world twice.
- `ago({ minutes, hours, days })` is an ISO time before now; negative numbers are in the future.
- The browser loads an attachment's `url` itself, not through `fetch`: point it at an asset or a `data:` URL.

## Installing it and changing the world

Install it before the app starts, in the window the app runs in:

```ts
const api = installMockApi(window, { world, handlers })
```

The world is never changed in place. Make a new one that shares what stayed the same:

```ts
api.update((world) => {
  const detail = world.boardDetails![shop.board.id]
  const tickets = detail.tickets.map((t) => (t.id === applePay.id ? { ...t, column: 'Review', run: null } : t))
  return withBoard(world, boardDetail({ ...detail, tickets }))
})
```

1. `update` compares the two worlds by reference to find the boards that changed, and returns their ids. A slice that
   isn't about one board, such as `claudeUsage`, counts as a change to all of them. `setWorld(next, boardIds?)` takes the
   boards from you instead, all of them when you don't say.
2. Every open fake `EventSource` gets a `change` event for each of those boards.
3. The app's `useLiveUpdates` refetches what is about the board, as it does with the server, and the router answers from
   the new world. Answers have no artificial delay.

Live updates don't refetch everything: Claude usage, the setup, the agents' switch and the app update are only read again
by the app's own polling, as with the real server.

## Handlers

Anything but a `GET` goes to `handlers`, by method and path under `/api`:

```ts
const handlers: Handlers = {
  'POST /plans/:id/approve': ({ params, world, update }) => {
    const next = approved(world, params.id)
    update(() => next)
    return { status: 200, json: next.planDetails?.[params.id] }
  },
}
```

`world` is the world when the call came in; `update` changes it as above, and the app hears of it once the handler
returns. A write without a handler answers 204 with a warning in the console: scenes mostly change the world from their
timeline and don't need the answer.

The router answers one write itself, when no handler does: `POST /boards/:id/jev-suggestion`, which the ticket dialog and
the new-ticket form send without being asked to. It answers with the board's `jevSuggestions` from the world, or as the
server does without a TypeSafe key (409). The story's world has Jev's answer for Lumen.

## The contract test

`contract.test.ts` guards that the mock answers like the real server. The types catch a missing required field, but not a
value the server always sends and the story leaves `null`, a key only one builder or one story object lacks, or a list
that carries more than the real one: a scene then shows a gap or a dash no user ever sees. The test seeds the real app
(`server/test-app.ts`, with its fake GitHub and Jev) through its API, asks it and `route` the same ten `GET`s (the boards
list, a board, a ticket's activity and run records, a board's plans, a plan, the overview and its activity, the setup
status and the agent services), for the story's world at `working` and `shipped`, and compares the shapes: every field of
the server's answer has to be in the mock's, with the same JSON type. A field only the mock has is printed, and fails
only if the type in `@shared/domain` doesn't have it.

A list has the shape all its elements share, so one object that lacks a field is found, and activity entries are compared
by their type. `null` and an empty list match anything, so the test also prints the fields the story never fills in.

It runs with `npm test`, or on its own, which prints those lines too:

```sh
ULTRAKANBAN_DB=:memory: npx tsx --test src/demo/mock/contract.test.ts
```

When it fails after the API changed, the message names the answer and the path, such as `board.autoMerge (missing)`:

1. Give the field a default in `builders.ts` (or `empty.ts`), so every world has it.
2. Then set it in the story (`../story/`), where a scene would show something other than the default.
3. Don't change the comparison to get it to pass. If the seed has nothing to show for a new field (the test passes and
   the story's gap goes unnoticed), add it to `seed()`.
