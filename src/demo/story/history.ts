import { API_BOARD, BOARD, WEBSITE_BOARD } from './ids.ts'
import type { Happening, LoopWorker, RunSpec, StoryTicket } from './log.ts'

/*
 * What the boards did in the two weeks before the story: finished tickets, with their runs and costs, for the overview,
 * the routing comparison and the history suggestion. Lumen's are archived (its done tickets are, after 3 days).
 */

/** The story minute of an hour (e.g. 9.5 for 9:30) on the `n`th working day before today, or of last Saturday (0). */
export type DayClock = (n: number, hour: number) => number

interface Row {
  number: number
  title: string
  /** The working day it was worked on, 1 being the last one before today; 0 is last Saturday. */
  day: number
  hour: number
  tags?: string[]
  epic?: string
  own?: LoopWorker
  jev?: readonly [LoopWorker, number]
  history?: LoopWorker
  codex?: boolean
  /** Each run's minutes, cost and turns. */
  runs: (readonly [number, number, number])[]
  /** Minutes from the pull request to its merge. */
  merge?: number
  /** It was given up on: its pull request closed and the ticket cancelled. */
  cancelled?: string
  files: string[]
}

const slug = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .split('-')
    .slice(0, 5)
    .join('-')

function finished(board: string, fallback: LoopWorker, row: Row, day: DayClock): StoryTicket {
  const start = day(row.day, row.hour)
  const log: Happening[] = [{ at: start, do: 'claim' }]
  let at = start + 0.4
  row.runs.forEach(([minutes, cost, turns], index) => {
    const run: RunSpec = { minutes, cost, turns }
    log.push({ at, do: 'run', run })
    at += minutes
    if (index === 0) {
      log.push(
        { at, do: 'open' },
        { at: at + 4.2, do: 'checks', status: index + 1 < row.runs.length ? 'failing' : 'passing' },
      )
      at += 14 + (row.number % 9) * 3
    } else log.push({ at: at + 4.6, do: 'checks', status: 'passing' })
  })
  const end = at + (row.merge ?? 38 + (row.number % 7) * 17)
  log.push(row.cancelled ? { at: end, do: 'comment', by: 'Maya', body: row.cancelled } : { at: end, do: 'merge' })
  if (row.cancelled) log.push({ at: end + 0.5, do: 'giveUp' })
  return {
    id: `${board}-${row.number}`,
    board,
    number: row.number,
    title: row.title,
    description: row.files.map((file) => `- [ ] \`${file}\``).join('\n'),
    column: 'Todo',
    createdAt: start - 190 - (row.number % 5) * 211,
    tags: row.tags,
    epic: row.epic,
    own: row.own,
    jev: row.jev,
    history: row.history,
    codex: row.codex,
    fallback,
    branch: slug(row.title),
    files: row.files,
    log,
  }
}

const LUMEN: Row[] = [
  {
    number: 26,
    title: 'Read-only link for a single note',
    day: 9,
    hour: 9.7,
    tags: ['feature'],
    own: 'sonnet',
    runs: [[9.1, 0.48, 37]],
    cancelled: 'Closing this: sharing moves to the API first, see the API board.',
    files: ['src/share/link.ts'],
  },
  {
    number: 27,
    title: 'Notebook icons are blurry on retina screens',
    day: 9,
    hour: 11.2,
    tags: ['bug'],
    jev: ['haiku', 0.75],
    runs: [[2.6, 0.07, 10]],
    files: ['src/notebooks/NotebookIcon.tsx'],
  },
  {
    number: 28,
    title: 'Rename “Notebook settings” to “Notebook details”',
    day: 9,
    hour: 14.4,
    tags: ['copy'],
    jev: ['haiku', 0.91],
    runs: [[2.2, 0.05, 8]],
    files: ['src/notebooks/NotebookMenu.tsx'],
  },
  {
    number: 29,
    title: 'Search misses notes with accents in the title',
    day: 9,
    hour: 15.9,
    tags: ['bug'],
    jev: ['sonnet', 0.82],
    runs: [[7.9, 0.46, 33]],
    files: ['src/search/normalize.ts', 'src/search/normalize.test.ts'],
  },
  {
    number: 30,
    title: 'Shortcut to move a note to another notebook',
    day: 8,
    hour: 9.3,
    tags: ['feature', 'editor'],
    own: 'sonnet',
    runs: [[6.4, 0.31, 27]],
    files: ['src/editor/shortcuts.ts', 'src/notebooks/MoveDialog.tsx'],
  },
  {
    number: 31,
    title: 'Onboarding checklist stays after every step is done',
    day: 8,
    hour: 10.8,
    tags: ['bug'],
    epic: 'Onboarding',
    jev: ['haiku', 0.78],
    runs: [[3.9, 0.09, 15]],
    files: ['src/onboarding/Checklist.tsx'],
  },
  {
    number: 32,
    title: 'Welcome note links to a page that no longer exists',
    day: 8,
    hour: 13.6,
    tags: ['copy'],
    epic: 'Onboarding',
    jev: ['haiku', 0.94],
    runs: [[1.7, 0.05, 7]],
    files: ['src/onboarding/welcome.md'],
  },
  {
    number: 33,
    title: 'Markdown export drops nested lists',
    day: 8,
    hour: 16.1,
    tags: ['bug'],
    jev: ['sonnet', 0.73],
    runs: [[8.8, 0.52, 36]],
    files: ['src/export/markdown.ts', 'src/export/markdown.test.ts'],
  },
  {
    number: 34,
    title: 'Word count in the status bar',
    day: 7,
    hour: 9.1,
    tags: ['feature', 'editor'],
    jev: ['opus', 0.58],
    runs: [[6.1, 0.74, 29]],
    files: ['src/editor/StatusBar.tsx', 'src/editor/count.ts'],
  },
  {
    number: 35,
    title: 'Billing emails show prices without the currency',
    day: 7,
    hour: 10.4,
    tags: ['bug'],
    epic: 'Billing',
    jev: ['sonnet', 0.86],
    runs: [[5.2, 0.27, 21]],
    files: ['src/billing/email.ts'],
  },
  {
    number: 36,
    title: 'Sidebar flickers when a notebook is renamed',
    day: 7,
    hour: 13.2,
    tags: ['bug'],
    history: 'sonnet',
    jev: ['sonnet', 0.64],
    runs: [[7.3, 0.41, 30]],
    files: ['src/notebooks/Sidebar.tsx'],
  },
  {
    number: 37,
    title: 'Format dates with Intl.DateTimeFormat everywhere',
    day: 7,
    hour: 15.5,
    jev: ['sonnet', 0.81],
    runs: [[9.4, 0.63, 40]],
    files: ['src/lib/dates.ts', 'src/lib/dates.test.ts'],
  },
  {
    number: 38,
    title: 'Rewrite the editor’s table plugin',
    day: 6,
    hour: 9.4,
    tags: ['editor'],
    own: 'opus',
    runs: [[11.6, 2.13, 61]],
    files: ['src/editor/table.ts', 'src/editor/table.test.ts'],
  },
  {
    number: 39,
    title: 'Coupon codes are case-sensitive at checkout',
    day: 6,
    hour: 9.9,
    tags: ['bug'],
    epic: 'Billing',
    jev: ['haiku', 0.88],
    runs: [[2.9, 0.06, 12]],
    files: ['src/billing/coupons.ts'],
  },
  {
    number: 40,
    title: 'Invite teammates from the onboarding screens',
    day: 6,
    hour: 10.6,
    tags: ['feature'],
    epic: 'Onboarding',
    own: 'opus',
    runs: [
      [10.9, 1.64, 52],
      [5.8, 0.49, 22],
    ],
    files: ['src/onboarding/InviteStep.tsx', 'src/api/invites.ts'],
  },
  {
    number: 41,
    title: 'Code blocks are unreadable in dark mode',
    day: 6,
    hour: 11.8,
    tags: ['bug', 'editor'],
    jev: ['sonnet', 0.79],
    runs: [[5.6, 0.24, 22]],
    files: ['src/editor/code.css'],
  },
  {
    number: 42,
    title: 'Paste an image from the clipboard into a note',
    day: 6,
    hour: 13.3,
    tags: ['feature', 'editor'],
    jev: ['opus', 0.76],
    runs: [[10.2, 1.47, 49]],
    files: ['src/editor/paste.ts', 'src/editor/images.ts'],
  },
  {
    number: 43,
    title: 'Trial banner counts the days in UTC',
    day: 6,
    hour: 14.7,
    tags: ['bug'],
    epic: 'Billing',
    jev: ['sonnet', 0.71],
    runs: [[4.8, 0.22, 19]],
    files: ['src/billing/TrialBanner.tsx'],
  },
  {
    number: 44,
    title: 'Remember the last opened notebook on each device',
    day: 6,
    hour: 15.6,
    tags: ['feature'],
    jev: ['opus', 0.49],
    runs: [[7.7, 0.88, 37]],
    cancelled: 'Not needed: the offline work keeps the last state per device anyway.',
    files: ['src/notebooks/last.ts'],
  },
  {
    number: 45,
    title: 'Slash menu: add “Table” and “Divider”',
    day: 6,
    hour: 16.8,
    tags: ['feature', 'editor'],
    jev: ['haiku', 0.83],
    runs: [[4.1, 0.11, 16]],
    files: ['src/editor/slash.ts'],
  },
  {
    number: 46,
    title: 'Titles over 200 characters break the tab bar',
    day: 5,
    hour: 9.6,
    tags: ['bug', 'editor'],
    history: 'sonnet',
    jev: ['haiku', 0.63],
    runs: [[6.6, 0.36, 26]],
    files: ['src/editor/Tabs.tsx'],
  },
  {
    number: 47,
    title: 'Skip the import step when there is nothing to import',
    day: 5,
    hour: 11.1,
    epic: 'Onboarding',
    jev: ['haiku', 0.9],
    runs: [[3.3, 0.07, 13]],
    files: ['src/onboarding/ImportStep.tsx'],
  },
  {
    number: 48,
    title: 'Deleting an account leaves notebooks in the search index',
    day: 5,
    hour: 14.2,
    tags: ['bug'],
    own: 'opus',
    runs: [[9.7, 1.26, 47]],
    files: ['src/search/index.ts', 'src/account/delete.ts'],
  },
  {
    number: 50,
    title: 'Split the editor out of the first bundle',
    day: 4,
    hour: 9.8,
    tags: ['performance'],
    jev: ['sonnet', 0.87],
    runs: [[8.4, 0.57, 35]],
    files: ['vite.config.ts', 'src/app/routes.tsx'],
  },
  {
    number: 51,
    title: 'Retry failed card payments from Settings, Billing',
    day: 4,
    hour: 11.4,
    tags: ['feature'],
    epic: 'Billing',
    jev: ['opus', 0.55],
    runs: [[10.8, 1.39, 51]],
    files: ['src/billing/RetryPayment.tsx', 'src/billing/client.ts'],
  },
  {
    number: 52,
    title: 'Tag filter forgets its selection on reload',
    day: 4,
    hour: 14.1,
    tags: ['bug'],
    jev: ['haiku', 0.72],
    runs: [[3.6, 0.08, 14]],
    files: ['src/notebooks/filters.ts'],
  },
  {
    number: 54,
    title: 'Spell check ignores the note’s language',
    day: 4,
    hour: 15.8,
    tags: ['bug', 'editor'],
    jev: ['sonnet', 0.8],
    runs: [[7.1, 0.38, 28]],
    cancelled: 'The browser decides this, not us. Closing it.',
    files: ['src/editor/Editor.tsx'],
  },
]

const API: Row[] = [
  {
    number: 112,
    title: 'Rate-limit the changes feed per account',
    day: 7,
    hour: 10.1,
    tags: ['feature'],
    runs: [[8.2, 0.43, 34]],
    files: ['src/routes/changes.ts', 'src/limits.ts'],
  },
  {
    number: 113,
    title: 'Changes feed returns deleted notes twice',
    day: 5,
    hour: 10.2,
    tags: ['bug'],
    own: 'opus',
    runs: [[10.3, 1.38, 48]],
    files: ['src/routes/changes.ts', 'src/db/notes.sql'],
  },
  {
    number: 114,
    title: 'Invoice PDFs show the wrong VAT line for Norway',
    day: 3,
    hour: 11.7,
    tags: ['bug'],
    runs: [[6.7, 0.35, 27]],
    files: ['src/billing/vat.ts'],
  },
  {
    number: 115,
    title: 'GET /invoices with cursor paging',
    day: 4,
    hour: 13.4,
    tags: ['feature'],
    runs: [[7.6, 0.39, 31]],
    files: ['src/routes/invoices.ts'],
  },
  {
    number: 116,
    title: 'Move background jobs to the shared queue',
    day: 6,
    hour: 12.2,
    codex: true,
    runs: [[11.4, 0.92, 0]],
    files: ['src/jobs/queue.ts'],
  },
  {
    number: 117,
    title: 'Drop the unused /v1/export route',
    day: 2,
    hour: 9.8,
    own: 'haiku',
    runs: [[2.4, 0.05, 9]],
    files: ['src/routes/export.ts'],
  },
  {
    number: 118,
    title: 'Return 409, not 500, when a note changed meanwhile',
    day: 1,
    hour: 14.6,
    tags: ['bug'],
    runs: [[5.9, 0.31, 23]],
    files: ['src/routes/notes.ts'],
  },
]

const WEBSITE: Row[] = [
  {
    number: 33,
    title: 'Pricing page: yearly prices per month',
    day: 8,
    hour: 11.3,
    runs: [[5.1, 0.26, 20]],
    files: ['src/pages/pricing.astro'],
  },
  {
    number: 35,
    title: 'Serve the hero images as WebP',
    day: 0,
    hour: 11.2,
    tags: ['performance'],
    own: 'haiku',
    runs: [[3.2, 0.05, 12]],
    files: ['public/hero/', 'src/components/Hero.astro'],
  },
  {
    number: 36,
    title: 'Broken link in the footer',
    day: 2,
    hour: 16.4,
    own: 'haiku',
    runs: [[1.4, 0.05, 7]],
    files: ['src/components/Footer.astro'],
  },
  {
    number: 37,
    title: 'Cookie banner covers the sign-up button on phones',
    day: 1,
    hour: 10.9,
    tags: ['bug'],
    runs: [[4.4, 0.23, 18]],
    files: ['src/components/CookieBanner.astro'],
  },
  {
    number: 38,
    title: 'Add the API docs to the sitemap',
    day: 3,
    hour: 15.2,
    runs: [[2.7, 0.12, 11]],
    files: ['astro.config.mjs'],
  },
  {
    number: 39,
    title: 'Code blocks overflow on narrow screens in the blog',
    day: 5,
    hour: 15.9,
    tags: ['bug'],
    runs: [[3.9, 0.19, 15]],
    files: ['src/styles/blog.css'],
  },
]

/** The boards' finished tickets of the two weeks before the story. */
export function historyTickets(day: DayClock): StoryTicket[] {
  return [
    ...LUMEN.map((row) => finished(BOARD, 'opus', row, day)),
    ...API.map((row) => finished(API_BOARD, 'sonnet', row, day)),
    ...WEBSITE.map((row) => finished(WEBSITE_BOARD, 'sonnet', row, day)),
  ]
}

/** What else is on the API and website boards now. */
export const OTHER_TICKETS: StoryTicket[] = [
  {
    id: `${API_BOARD}-119`,
    board: API_BOARD,
    number: 119,
    title: 'Changes feed by cursor, for offline sync',
    description:
      'The app’s sync engine pulls `GET /changes?after=<cursor>`. Today the feed takes a timestamp, which skips notes saved in the same millisecond.\n\n- [ ] Opaque cursor of (updated_at, id)\n- [ ] Keep `since=` working for old clients until March\n- [ ] Index on notes(updated_at, id)',
    column: 'Todo',
    createdAt: -2 * 1440 + 30,
    tags: ['feature'],
    priority: 'high',
    codex: true,
    fallback: 'sonnet',
    branch: 'changes-cursor',
    files: ['src/routes/changes.ts', 'src/db/cursor.ts', 'src/routes/changes.test.ts'],
    log: [
      { at: -41.5, do: 'claim' },
      { at: -41, do: 'run', run: { minutes: 11.8, cost: 0.71, turns: 0 } },
      { at: 112.6, do: 'run', run: { minutes: 9.6, cost: 0.66, turns: 0 } },
      { at: 122.3, do: 'open' },
      { at: 126.8, do: 'checks', status: 'passing' },
      { at: 131.5, do: 'merge' },
    ],
  },
  {
    id: `${API_BOARD}-120`,
    board: API_BOARD,
    number: 120,
    title: 'Return a 410 for cursors older than 30 days',
    description:
      'Clients that were offline longer must start over instead of reading a month of changes.\n\nBlocked by #119',
    column: 'Todo',
    createdAt: -1440 + 120,
    tags: ['feature'],
    fallback: 'sonnet',
    branch: 'expired-cursor',
    files: ['src/routes/changes.ts'],
    log: [],
  },
  {
    id: `${API_BOARD}-121`,
    board: API_BOARD,
    number: 121,
    title: 'Log queries slower than 500 ms',
    description: '',
    column: 'Backlog',
    createdAt: -6 * 1440,
    fallback: 'sonnet',
    branch: 'slow-query-log',
    files: ['src/db/pool.ts'],
    log: [],
  },
  {
    id: `${WEBSITE_BOARD}-40`,
    board: WEBSITE_BOARD,
    number: 40,
    title: 'Changelog entry for offline mode',
    description: 'Once it ships. A short video of the train case, and the three things it doesn’t do yet.',
    column: 'Backlog',
    createdAt: 98.2,
    tags: ['copy'],
    fallback: 'sonnet',
    branch: 'changelog-offline',
    files: ['src/content/changelog/offline-mode.md'],
    log: [],
  },
  {
    id: `${WEBSITE_BOARD}-41`,
    board: WEBSITE_BOARD,
    number: 41,
    title: 'Pricing table for teams',
    description: '',
    column: 'Backlog',
    createdAt: -8 * 1440,
    tags: ['feature'],
    fallback: 'sonnet',
    branch: 'team-pricing',
    files: ['src/pages/pricing.astro'],
    log: [],
  },
]
