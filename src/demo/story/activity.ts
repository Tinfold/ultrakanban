import type { FailingCheck } from '@shared/domain'
import type { RunSpec } from './log.ts'

// What the agents and Maya write on the three tickets the story opens: the sync engine, the edit queue and the
// conflict dialog, and the app shell's failing check.

const call = (tool: string, summary: string, error = false) => ({ tool, summary, error })

export const APP_SHELL_FAILURE: Omit<FailingCheck, 'url'> = {
  name: 'e2e (chromium)',
  conclusion: 'failure',
  excerpt: `✘ e2e/offline.spec.ts:18:3 › reload without a connection shows the app (5.1s)
  Error: expect(page.getByRole('heading', { name: 'All notes' })).toBeVisible()
  Received: page shows "No internet"
    at e2e/offline.spec.ts:27:61
  1 failed, 23 passed (41.6s)`,
}

export const OFFLINE_QUEUE_ACTIVITY = {
  plan: `The queue gets its own object store next to \`notes\` in \`src/store/indexeddb.ts\` (schema version 3), so a save and its queue entry go in one transaction.

1. \`enqueue(noteId, patch)\` replaces a note’s waiting entry instead of adding one, so 200 keystrokes offline send once.
2. \`drain(send)\` goes oldest first, one note at a time; a 4xx stops that note and keeps the rest going.
3. Retries wait 2 s, 4 s, 8 s… up to 5 minutes.

Size M: one new module and a schema bump.`,
  message: `Opened the pull request for the edit queue.

- \`src/sync/queue.ts\`: \`enqueue\`, \`drain\` and \`pending()\`, stored in the new \`queue\` object store (schema version 3, with a migration from 2).
- Several edits of one note fold into the last one; the test with 200 edits offline sends 1 request per note.
- A 4xx stops the note it belongs to and is kept for the sync engine to show; other notes go on.

Tests: 31 new in \`src/sync/queue.test.ts\`, all passing, typecheck and lint clean.`,
}

const ENGINE_STEPS = [
  call('Read', 'src/sync/queue.ts'),
  call('Read', 'src/store/indexeddb.ts'),
  call('Grep', 'cursor in src/api'),
  call('Read', 'src/api/changes.ts'),
  call('Read', 'docs/api/changes.md'),
  call('Glob', 'src/sync/**/*.ts'),
  call('Bash', 'git log --oneline -8 -- src/sync'),
]

export const SYNC_ENGINE_ACTIVITY = {
  planRun: {
    message: 'Posted a plan of size L, which the board holds for approval.',
    steps: ENGINE_STEPS,
  } satisfies Partial<RunSpec>,
  plan: `Size **L**: the engine is the piece everything else meets in, so I’d like a yes before I write it.

1. \`src/sync/engine.ts\`: a loop that pushes the queue in batches of 50, then pulls \`GET /changes?after=<cursor>\` until it is empty, and saves the cursor last, so a crash pulls again rather than skipping.
2. \`src/sync/lock.ts\`: only the tab holding the \`lumen-sync\` Web Lock syncs; the others listen on a BroadcastChannel.
3. A note changed on both sides goes to \`resolveConflict()\` from #71, which I build against until it is merged.
4. A test server in \`src/sync/engine.test.ts\` that drops every third request and answers out of order.

The pull request will be stacked on #71’s branch, \`offline/conflicts\`.`,
  failedRun: {
    outcome: 'failed',
    exitCode: 1,
    message: `The run stopped: \`npx vitest run src/sync/engine.test.ts\` ran out of memory (JavaScript heap out of memory) in “pulls everything after a month offline”. The fake server answered every page with the same cursor, so the pull never ended. Nothing was pushed.`,
    steps: [
      ...ENGINE_STEPS.slice(0, 2),
      call('Edit', 'src/sync/engine.ts'),
      call('Edit', 'src/sync/cursor.ts'),
      call('Edit', 'src/sync/lock.ts'),
      call('Edit', 'src/sync/engine.test.ts'),
      call('Bash', 'npx vitest run src/sync/engine.test.ts', true),
      call('Read', 'src/sync/engine.test.ts'),
      call('Edit', 'src/sync/engine.test.ts'),
      call('Bash', 'npx vitest run src/sync/engine.test.ts -t "a month offline"', true),
    ],
  } satisfies Partial<RunSpec>,
  run: {
    message: `Opened the sync engine’s pull request, stacked on #71 (\`offline/conflicts\`).

- Push in batches of 50; the server’s confirmation removes them from the queue.
- Pull by cursor until a page comes back empty; the cursor is saved after the page’s notes, so a crash pulls again rather than skipping. The last run failed on a fake server that never advanced the cursor: the engine now stops and reports a cursor that didn’t move.
- One tab syncs (\`navigator.locks\`); the others hear of it over a BroadcastChannel.

Tests: 44 in \`src/sync/engine.test.ts\`, including a month offline and a server that drops every third request.`,
  } satisfies Partial<RunSpec>,
  handover:
    'Ready for review, stacked on #71: it merges after that one. I filed #73 for something I ran into: a browser low on disk may clear the local copy.',
}

export const CONFLICTS_ACTIVITY = {
  plan: `\`resolveConflict(base, ours, theirs)\` in \`src/sync/merge.ts\`, a three-way merge by paragraph: what only one side changed is taken, and paragraphs changed on both sides are returned as conflicts. The dialog, \`src/sync/ConflictDialog.tsx\`, shows each one with its device and time and lets the person pick. Size M.`,
  message: `Opened the pull request for conflicts: the merge by paragraph and the dialog. A screenshot of the dialog is attached.

\`resolveConflict()\` is pure and has 27 tests, among them a paragraph moved on one side and edited on the other.`,
  feedback:
    'Nice. Make “Keep both” the default button: someone who doesn’t read the dialog shouldn’t lose a paragraph.',
  fix: '“Keep both” is the default now, and Enter picks it. Updated the dialog’s tests.',
  answer: 'Done: “Keep both” is the default, and Enter picks it. Checks are running.',
}

export const APP_SHELL_ACTIVITY = {
  fix: 'Fixed the failing check: the test fetched `/` before the service worker had activated. It now waits for `navigator.serviceWorker.ready`, and the worker calls `clients.claim()`, so a first visit is cached too.',
  fixed:
    'The e2e check failed because the first visit wasn’t cached: the worker only took over from the second load. It now claims the page at once (`clients.claim()`), and the test waits for it. Pushed, checks are running.',
}
