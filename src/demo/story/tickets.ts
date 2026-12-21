import { BOARD, NUMBERS, PERSON, TICKETS, type TicketKey } from './ids.ts'
import type { Happening, RunSpec, StoryTicket } from './log.ts'
import { offlineBadgePng, conflictDialogPng } from './assets.ts'
import { plannedDescription, PLAN_TIMES, PROPOSED } from './plan.ts'
import {
  APP_SHELL_ACTIVITY,
  APP_SHELL_FAILURE,
  CONFLICTS_ACTIVITY,
  OFFLINE_QUEUE_ACTIVITY,
  SYNC_ENGINE_ACTIVITY,
} from './activity.ts'

/*
 * The Lumen board's tickets that are on it when the story starts or come with the plan. Times are minutes of the
 * story's clock: 0 is the moment 'empty', and a ticket from yesterday is about -1440.
 */

/** When the board's auto-merge was switched on. */
export const AUTO_MERGE_AT = 96.4

const run = (minutes: number, cost: number, turns: number, more: Partial<RunSpec> = {}): RunSpec => ({
  minutes,
  cost,
  turns,
  ...more,
})

/** An agent takes it and works on it. */
const work = (at: number, spec: RunSpec): Happening[] => [
  { at, do: 'claim' },
  { at: at + 0.4, do: 'run', run: spec },
]
/** Its run's pull request, opened when the run ends, and its checks. */
const pullRequest = (at: number, passing: number): Happening[] => [
  { at, do: 'open' },
  { at: passing, do: 'checks', status: 'passing' },
]

const story = (key: TicketKey, ticket: Omit<StoryTicket, 'id' | 'board' | 'number' | 'fallback'>): StoryTicket => ({
  ...ticket,
  id: TICKETS[key],
  board: BOARD,
  number: NUMBERS[key],
  fallback: 'opus',
})

const checklist = (text: string, steps: string[]) => `${text}\n\n${steps.map((step) => `- [ ] ${step}`).join('\n')}`

const BEFORE: StoryTicket[] = [
  story('notebookPdf', {
    title: 'Export a whole notebook as one PDF',
    description: checklist(
      'People ask for it to print a notebook for a meeting. One page per note, with a table of contents.',
      ['Contents page with links', 'Page breaks between notes', 'Keep code blocks from splitting across pages'],
    ),
    column: 'Backlog',
    createdAt: -12 * 1440 - 140,
    tags: ['feature'],
    jev: ['opus', 0.72],
    branch: 'export/notebook-pdf',
    files: ['src/export/pdf.ts'],
    log: [],
  }),
  story('proration', {
    title: 'Yearly plans are prorated one day short',
    description: checklist(
      'Upgrading from monthly to yearly on the 31st charges for one day too few. `daysBetween` counts the first day but not the last.',
      ['Fix `daysBetween` in `src/billing/proration.ts`', 'Tests for the 31st, February and a leap year'],
    ),
    column: 'Backlog',
    createdAt: -9 * 1440 - 380,
    tags: ['bug'],
    epic: 'Billing',
    priority: 'high',
    due: -2,
    jev: ['sonnet', 0.84],
    branch: 'fix/yearly-proration',
    files: ['src/billing/proration.ts', 'src/billing/proration.test.ts'],
    log: [
      { at: 95.2, do: 'move', to: 'Todo' },
      ...work(95.8, run(8.3, 0.37, 29)),
      ...pullRequest(104.5, 108.8),
      { at: 109.4, do: 'merge', by: 'auto-merge' },
    ],
  }),
  story('invoices', {
    title: 'Show past invoices in Settings, Billing',
    description:
      'Customers write to support for a copy of an invoice. Let them find it themselves.\n\nThe work is in the three sub-tickets; this one ends with the page in the settings menu.',
    column: 'Backlog',
    createdAt: -3 * 1440 - 610,
    tags: ['feature'],
    epic: 'Billing',
    priority: 'medium',
    history: 'sonnet',
    jev: ['sonnet', 0.66],
    branch: 'billing/invoices-page',
    files: ['src/settings/BillingPage.tsx', 'src/settings/routes.ts'],
    log: [
      { at: 60.5, do: 'move', to: 'Todo' },
      ...work(75.6, run(8.4, 0.36, 28)),
      ...pullRequest(84.4, 88.9),
      { at: 92.1, do: 'merge' },
    ],
  }),
  story('invoiceList', {
    title: 'Invoice list in the billing client',
    description: checklist('`listInvoices()` and `getInvoice()` in `src/billing/client.ts`, typed from the API.', [
      'Paging with the cursor the API returns',
      'Amounts as integer cents, never floats',
    ]),
    column: 'Todo',
    createdAt: -3 * 1440 - 600,
    tags: ['feature'],
    epic: 'Billing',
    parent: TICKETS.invoices,
    jev: ['sonnet', 0.83],
    branch: 'billing/invoice-client',
    files: ['src/billing/client.ts', 'src/billing/client.test.ts'],
    log: [...work(-1290, run(7.7, 0.33, 31)), ...pullRequest(-1281.6, -1277.2), { at: -1213, do: 'merge' }],
  }),
  story('invoiceDownload', {
    title: 'Download an invoice as a PDF',
    description: checklist('A button on each invoice that downloads the PDF the API renders.', [
      'File name `lumen-invoice-<number>.pdf`',
      'Spinner while it downloads, toast when it fails',
    ]),
    column: 'Todo',
    createdAt: -3 * 1440 - 596,
    epic: 'Billing',
    parent: TICKETS.invoices,
    jev: ['sonnet', 0.86],
    branch: 'billing/invoice-pdf',
    files: ['src/billing/InvoiceList.tsx', 'src/billing/download.ts', 'src/billing/download.test.ts'],
    log: [...work(-4.2, run(9.6, 0.41, 36)), ...pullRequest(5.8, 10.1), { at: 36.4, do: 'merge' }],
  }),
  story('invoiceStates', {
    title: 'Empty, loading and failed states for invoices',
    description: checklist('What the invoice list shows before there is one, while it loads, and when the API fails.', [
      'Empty state with a link to the plans page',
      'Skeleton rows while loading',
      'Retry button on errors',
    ]),
    column: 'Backlog',
    createdAt: -3 * 1440 - 590,
    tags: ['copy'],
    epic: 'Billing',
    parent: TICKETS.invoices,
    jev: ['haiku', 0.74],
    branch: 'billing/invoice-states',
    files: ['src/billing/InvoiceList.tsx', 'src/billing/InvoiceList.test.tsx'],
    log: [
      { at: 38.2, do: 'move', to: 'Todo' },
      ...work(39.1, run(7.4, 0.07, 26)),
      ...pullRequest(46.9, 50.3),
      { at: 55.2, do: 'merge' },
    ],
  }),
  story('scrollJump', {
    title: 'Editor jumps to the top when you switch notes',
    description: checklist(
      'Going back to a long note should land where you left it. The editor remounts on every switch and loses its scroll position.',
      ['Remember the position per note in `src/editor/scroll.ts`', 'Restore it after the content is laid out'],
    ),
    column: 'Todo',
    createdAt: -2 * 1440 + 55,
    tags: ['bug', 'editor'],
    priority: 'medium',
    jev: ['opus', 0.52],
    branch: 'fix/editor-scroll-position',
    files: ['src/editor/scroll.ts', 'src/editor/Editor.tsx', 'src/editor/scroll.test.ts'],
    log: [...work(-31.4, run(9.9, 0.83, 44)), ...pullRequest(-21.1, -16.8), { at: 16.2, do: 'merge' }],
  }),
  story('bigNotebooks', {
    title: 'Opening a notebook with 2,000 notes takes 4 seconds',
    description: checklist('Profiled: `sortNotes` runs once per note in the sidebar.', [
      'Sort once, in `src/notebooks/sidebar.ts`',
      'Virtualize the list past 300 notes',
    ]),
    column: 'Todo',
    createdAt: -2 * 1440 - 200,
    tags: ['performance'],
    codex: true,
    branch: 'perf/big-notebooks',
    files: ['src/notebooks/sidebar.ts', 'src/notebooks/Sidebar.tsx', 'src/notebooks/sidebar.test.ts'],
    log: [...work(-1338, run(11.2, 0.58, 0)), ...pullRequest(-1326.3, -1320.9), { at: -1262, do: 'merge' }],
  }),
  story('pastedTables', {
    title: 'Pasted tables lose their header row',
    description: checklist('A table pasted from a spreadsheet comes in with its first row as an ordinary row.', [
      'Read `<thead>` and `<th>` in `src/editor/paste.ts`',
      'Test with the clipboard of three spreadsheet apps',
    ]),
    column: 'Backlog',
    createdAt: -1440 - 75,
    tags: ['bug', 'editor'],
    jev: ['sonnet', 0.61],
    history: 'sonnet',
    branch: 'fix/paste-table-header',
    files: ['src/editor/paste.ts', 'src/editor/table.ts', 'src/editor/paste.test.ts'],
    log: [
      { at: 24.1, do: 'move', to: 'Todo' },
      ...work(24.9, run(8.6, 0.39, 31)),
      ...pullRequest(33.9, 38.4),
      { at: 44.3, do: 'merge' },
    ],
  }),
  story('trashTypo', {
    title: 'Typo in the empty trash message',
    description: '“Notes in the trash are deleted after 30 days” reads “deleted after 30 day”.',
    column: 'Todo',
    createdAt: -1.3,
    tags: ['copy'],
    priority: 'low',
    jev: ['haiku', 0.96],
    branch: 'fix/trash-copy',
    files: ['src/trash/EmptyTrash.tsx'],
    log: [...work(1.6, run(1.4, 0.05, 9)), ...pullRequest(3.4, 6.2), { at: 9.1, do: 'merge' }],
  }),
]

const planned = (key: TicketKey) => {
  const proposed = PROPOSED.find((ticket) => ticket.key === key)!
  return {
    title: proposed.title,
    description: plannedDescription(proposed),
    column: 'Todo',
    createdAt: PLAN_TIMES.approved,
    tags: proposed.tags,
    epic: proposed.epic === 'offline' ? 'Offline mode' : 'Onboarding',
    priority: proposed.priority,
    size: proposed.estimate,
    own: proposed.own ?? undefined,
  }
}

/** A plan the agent posts as its run starts, for the tickets the story opens. */
const posts = (at: number, body: string, held = false): Happening => ({ at, do: 'plan', body, held })

const PLANNED: StoryTicket[] = [
  story('localStore', {
    ...planned('localStore'),
    branch: 'offline/local-store',
    files: ['src/store/indexeddb.ts', 'src/store/notes.ts', 'src/store/migrations.ts', 'src/store/notes.test.ts'],
    log: [...work(32.6, run(10.4, 1.31, 52)), ...pullRequest(43.4, 47.1), { at: 48.3, do: 'merge' }],
  }),
  story('connection', {
    ...planned('connection'),
    jev: ['sonnet', 0.88],
    branch: 'offline/connection',
    files: ['src/sync/connection.ts', 'src/sync/ping.ts', 'src/sync/connection.test.ts'],
    log: [...work(33.1, run(4.3, 0.21, 19)), ...pullRequest(37.8, 40.6), { at: 45.2, do: 'merge' }],
  }),
  story('appShell', {
    ...planned('appShell'),
    branch: 'offline/app-shell',
    files: ['src/app/service-worker.ts', 'src/app/boot.ts', 'src/app/service-worker.test.ts', 'e2e/offline.spec.ts'],
    log: [
      ...work(53.1, run(8.7, 0.44, 33)),
      { at: 62.1, do: 'open' },
      { at: 66.5, do: 'checks', status: 'failing', failing: [APP_SHELL_FAILURE] },
      { at: 70.9, do: 'run', run: run(5.2, 0.17, 14, { message: APP_SHELL_ACTIVITY.fix }) },
      { at: 76.2, do: 'comment', body: APP_SHELL_ACTIVITY.fixed },
      { at: 76.2, do: 'checks', status: 'pending' },
      { at: 80.4, do: 'checks', status: 'passing' },
      { at: 97.1, do: 'merge', by: 'auto-merge' },
    ],
  }),
  story('offlineQueue', {
    ...planned('offlineQueue'),
    jev: ['opus', 0.81],
    branch: 'offline/edit-queue',
    files: ['src/sync/queue.ts', 'src/store/indexeddb.ts', 'src/sync/queue.test.ts'],
    log: [
      ...work(48.7, run(10.6, 1.18, 47, { message: OFFLINE_QUEUE_ACTIVITY.message })),
      posts(49.6, OFFLINE_QUEUE_ACTIVITY.plan),
      ...pullRequest(59.6, 62.9),
      { at: 64.2, do: 'merge' },
    ],
  }),
  story('offlineBadge', {
    ...planned('offlineBadge'),
    branch: 'offline/toolbar-badge',
    files: ['src/editor/OfflineBadge.tsx', 'src/editor/Toolbar.tsx', 'src/editor/OfflineBadge.test.tsx'],
    log: [
      ...work(68.6, run(6.3, 0.06, 23)),
      { at: 74.9, do: 'attach', filename: 'offline-badge.png', url: offlineBadgePng, size: 43_047 },
      ...pullRequest(74.9, 79.2),
      {
        at: 91.3,
        do: 'comment',
        by: PERSON,
        body: 'Looks good. Use the muted text colour for “saved on this device”, so it doesn’t read like an error.',
      },
      { at: 94.9, do: 'run', run: run(3.4, 0.03, 11) },
      { at: 98.4, do: 'comment', body: 'Changed it to `text-muted-foreground`, and the icon too. Checks are running.' },
      { at: 98.4, do: 'checks', status: 'pending' },
      { at: 102.4, do: 'checks', status: 'passing' },
      { at: 103.1, do: 'merge', by: 'auto-merge' },
    ],
  }),
  story('pinNotebooks', {
    ...planned('pinNotebooks'),
    jev: ['sonnet', 0.79],
    branch: 'onboarding/offline-notebooks',
    files: ['src/onboarding/OfflineStep.tsx', 'src/app/boot.ts', 'src/settings/StoragePage.tsx'],
    log: [
      ...work(61.8, run(9.3, 0.52, 38)),
      ...pullRequest(71.5, 75.3),
      { at: 98.6, do: 'conflict', found: true },
      {
        at: 101.7,
        do: 'run',
        run: run(5.1, 0.19, 16, {
          message:
            'Rebased on main: kept both changes to `src/app/boot.ts` (the service worker and the storage request). Tests pass.',
        }),
      },
      { at: 106.9, do: 'conflict', found: false },
      { at: 106.9, do: 'checks', status: 'pending' },
      { at: 110.2, do: 'checks', status: 'passing' },
      { at: 110.8, do: 'merge', by: 'auto-merge' },
    ],
  }),
  story('syncEngine', {
    ...planned('syncEngine'),
    branch: 'offline/sync-engine',
    base: 'offline/conflicts',
    files: ['src/sync/engine.ts', 'src/sync/cursor.ts', 'src/sync/lock.ts', 'src/sync/engine.test.ts'],
    log: [
      { at: 64.6, do: 'claim' },
      { at: 65.0, do: 'run', run: run(3.4, 0.34, 16, SYNC_ENGINE_ACTIVITY.planRun) },
      posts(68.4, SYNC_ENGINE_ACTIVITY.plan, true),
      { at: 72.0, do: 'approve' },
      { at: 72.5, do: 'run', run: run(8.8, 0.71, 31, SYNC_ENGINE_ACTIVITY.failedRun) },
      { at: 82.0, do: 'run', run: run(11.3, 1.22, 54, SYNC_ENGINE_ACTIVITY.run) },
      { at: 93.4, do: 'comment', body: SYNC_ENGINE_ACTIVITY.handover },
      ...pullRequest(93.4, 97.8),
      { at: 102.6, do: 'merge', by: 'auto-merge' },
    ],
  }),
  story('conflicts', {
    ...planned('conflicts'),
    branch: 'offline/conflicts',
    files: ['src/sync/merge.ts', 'src/sync/ConflictDialog.tsx', 'src/sync/merge.test.ts'],
    log: [
      ...work(65.1, run(10.7, 1.09, 49, { message: CONFLICTS_ACTIVITY.message })),
      posts(66.0, CONFLICTS_ACTIVITY.plan),
      { at: 75.9, do: 'attach', filename: 'conflict-dialog.png', url: conflictDialogPng, size: 82_787 },
      ...pullRequest(75.9, 80.2),
      { at: 84.3, do: 'comment', by: PERSON, body: CONFLICTS_ACTIVITY.feedback },
      { at: 85.8, do: 'run', run: run(8.8, 0.47, 24, { message: CONFLICTS_ACTIVITY.fix }) },
      { at: 94.6, do: 'comment', body: CONFLICTS_ACTIVITY.answer },
      { at: 94.6, do: 'checks', status: 'pending' },
      { at: 100.3, do: 'checks', status: 'passing' },
      { at: 101.4, do: 'merge', by: 'auto-merge' },
    ],
  }),
  story('tourStep', {
    ...planned('tourStep'),
    jev: ['haiku', 0.93],
    noAutoMerge: true,
    branch: 'onboarding/offline-tour-step',
    files: ['src/onboarding/steps.ts', 'src/onboarding/Tour.tsx', 'src/onboarding/steps.test.ts'],
    log: [
      { at: 103.9, do: 'claim' },
      { at: 104.2, do: 'run', run: run(4.6, 0.05, 17) },
      ...pullRequest(108.8, 112.6),
      {
        at: 108.8,
        do: 'comment',
        body: 'The step’s copy is in `src/onboarding/steps.ts`, line 41. Marked not to merge automatically, as the ticket asks for a look at the wording first.',
      },
    ],
  }),
]

const FILED: StoryTicket[] = [
  story('evictNotes', {
    title: 'Evict old notes when the browser runs low on storage',
    description: checklist(
      'Found while working on #70: when `navigator.storage.estimate()` reports less than 10% free, Chrome may clear our IndexedDB without asking.',
      ['Evict notes not opened in 60 days, never pinned ones', 'Say in Settings, Storage what was evicted'],
    ),
    column: 'Backlog',
    createdAt: 93.6,
    createdBy: 'claude/opus/high',
    tags: ['sync'],
    epic: 'Offline mode',
    jev: ['sonnet', 0.77],
    branch: 'offline/evict-old-notes',
    files: ['src/store/evict.ts', 'src/settings/StoragePage.tsx', 'src/store/evict.test.ts'],
    log: [{ at: 127.6, do: 'move', to: 'Todo' }, ...work(128.4, run(10.9, 0.48, 41))],
  }),
  story('offlineImages', {
    title: 'Keep images of pinned notebooks offline too',
    description:
      'Text works offline now; images show a broken icon. Cache the images of pinned notebooks, up to 200 MB.',
    column: 'Todo',
    createdAt: 135.7,
    tags: ['feature'],
    epic: 'Offline mode',
    branch: 'offline/images',
    files: ['src/sync/images.ts'],
    log: [],
  }),
]

/** Every ticket of the Lumen board in the story, in the order of their numbers. */
export const LUMEN_TICKETS: StoryTicket[] = [...BEFORE, ...PLANNED, ...FILED]
