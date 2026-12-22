import type { PlanComment, PlanDetail, PlanProposal, PlanRevision, PlanTicket, TicketSize } from '@shared/domain'
import { planUrl } from '@shared/plans'
import { planComment, planDetail, planRevision } from '../mock/builders.ts'
import { BOARD, NUMBERS, PERSON, PLAN, TICKETS, type TicketKey } from './ids.ts'
import { exactCost, type LoopWorker, usageEntry, type UsageEntry, WORKERS } from './log.ts'

const PLANNER = WORKERS.opus.name

export const PLAN_TITLE = 'Offline mode'

/** When things happen to the plan, in minutes of the story's clock. */
export const PLAN_TIMES = {
  created: 4,
  drafting: 4.6,
  drafted: 12.8,
  commented: 19.2,
  revising: 20.1,
  revised: 24.4,
  approved: 31.1,
} as const

const GOAL = `Notes should work without a connection. Open the app on a train, read and edit anything you had open before, and have it all sync once you are back online.

- Nothing typed offline may get lost, also when the tab is closed before it synced.
- It must be clear what is synced and what isn't.
- Text only for now. Images can wait.`

/** A ticket of the plan: what it proposes, and whose setting it sets (null leaves the model and effort to routing). */
interface Proposed {
  key: TicketKey
  title: string
  text: string
  steps: string[]
  epic: 'offline' | 'onboarding'
  tags?: string[]
  priority?: PlanTicket['priority']
  blockedBy?: TicketKey[]
  estimate: TicketSize
  own: LoopWorker | null
}

const localStore: Proposed = {
  key: 'localStore',
  title: 'Keep every note in IndexedDB, behind the note store',
  text: '`src/store/notes.ts` sends a request for every read and save. Put a local copy behind the same functions, so nothing that calls them has to change.',
  steps: [
    'Schema and migrations in `src/store/indexeddb.ts`',
    'Reads answer from the local copy, then refresh it from the API',
    'Saves write locally first and return at once',
    'First start copies the notes of the last 90 days',
  ],
  epic: 'offline',
  tags: ['sync'],
  priority: 'high',
  estimate: 'M',
  own: 'opus',
}

const connection: Proposed = {
  key: 'connection',
  title: 'Notice when the connection drops and comes back',
  text: '`navigator.onLine` says yes on a Wi-Fi without internet. Ask our own `/ping` instead, and tell the rest of the app through one hook.',
  steps: [
    '`useConnection()` in `src/sync/connection.ts`: online, offline or unstable',
    'Ping after a failed request and then every 20 seconds until it answers',
    'No pings from a tab in the background',
  ],
  epic: 'offline',
  tags: ['sync'],
  estimate: 'S',
  own: 'sonnet',
}

const appShell: Proposed = {
  key: 'appShell',
  title: 'Start the app without a connection',
  text: 'A service worker that caches the app shell, so a reload on a train shows the app and not the browser’s error page.',
  steps: [
    'Cache the HTML, scripts, styles and fonts of the current build',
    'Serve them when the network doesn’t answer within 3 seconds',
    'Drop the previous build’s cache once no tab uses it',
    'e2e test: load, go offline, reload',
  ],
  epic: 'offline',
  priority: 'medium',
  estimate: 'M',
  own: 'sonnet',
}

const offlineQueue: Proposed = {
  key: 'offlineQueue',
  title: 'Queue edits made offline and send them in order',
  text: 'Every save also goes into a queue that survives a reload. It sends once the connection is back, oldest first, and one note’s edits never overtake each other.',
  steps: [
    'Store the queue next to the notes in IndexedDB',
    'Fold several edits of one note into the last one',
    'Retry with a growing wait, and stop on a 4xx',
    'Test: 200 edits offline, close the tab, reopen, reconnect',
  ],
  epic: 'offline',
  tags: ['sync'],
  priority: 'high',
  blockedBy: ['localStore'],
  estimate: 'M',
  own: 'opus',
}

const offlineBadge: Proposed = {
  key: 'offlineBadge',
  title: 'Offline badge in the editor toolbar',
  text: 'A small badge next to the note’s title: “Offline, saved on this device”, and “Syncing 3 notes” while the queue empties.',
  steps: [
    'Badge in `src/editor/Toolbar.tsx`, from `useConnection()`',
    'Announce changes to screen readers',
    'Stories for the three states',
  ],
  epic: 'offline',
  tags: ['editor'],
  priority: 'low',
  blockedBy: ['connection'],
  estimate: 'S',
  own: 'haiku',
}

const pinNotebooks: Proposed = {
  key: 'pinNotebooks',
  title: 'Let people pick notebooks to keep offline during setup',
  text: 'The last step of the welcome screens asks which notebooks to keep on this device. It preselects the three opened most.',
  steps: [
    'Step with a checkbox and the size of each notebook',
    'Ask the browser for persistent storage when one is picked',
    'Same list under Settings, Storage',
  ],
  epic: 'onboarding',
  priority: 'medium',
  blockedBy: ['localStore'],
  estimate: 'M',
  own: 'sonnet',
}

const syncEngine: Proposed = {
  key: 'syncEngine',
  title: 'Sync engine: push the queue, pull what changed',
  text: 'One loop that brings both sides together: it sends what is queued, then asks the API for everything after the last cursor and writes it to the local copy.',
  steps: [
    'Push in batches of 50 and drop what the server confirmed',
    'Pull by cursor, also after weeks offline',
    'Only one tab syncs at a time (Web Locks)',
    'Hand a note changed on both sides to `resolveConflict()`',
    'Test against a server that fails every third request',
  ],
  epic: 'offline',
  tags: ['sync'],
  priority: 'high',
  blockedBy: ['offlineQueue'],
  estimate: 'L',
  own: 'opus',
}

/** The sync engine before Maya's comment, when it still did the conflicts too. */
const syncEngineWithConflicts: Proposed = {
  ...syncEngine,
  title: 'Sync engine: push the queue, pull changes, settle conflicts',
  steps: [
    ...syncEngine.steps.slice(0, 3),
    'Merge a note changed on both sides paragraph by paragraph',
    'Ask which version to keep when a paragraph changed twice',
    syncEngine.steps[4],
  ],
}

const conflicts: Proposed = {
  key: 'conflicts',
  title: 'Ask which version to keep when both sides changed',
  text: 'Most notes edited in two places merge by paragraph. When the same paragraph changed twice, show both versions side by side and let the person choose. Nothing is thrown away.',
  steps: [
    '`resolveConflict()` in `src/sync/merge.ts`, by paragraph',
    'Dialog with both versions and where each was written',
    '“Keep both” puts the second version below the first',
    'The version not kept stays in the note’s history',
  ],
  epic: 'offline',
  tags: ['sync', 'editor'],
  priority: 'high',
  blockedBy: ['offlineQueue'],
  estimate: 'M',
  own: 'opus',
}

const tourStep: Proposed = {
  key: 'tourStep',
  title: 'Say in the first-run tour that notes work offline',
  text: 'One step, after “Your first note”. It points at the offline badge and says what happens to edits on a train.',
  steps: ['Step and copy in `src/onboarding/steps.ts`', 'Skip it when the browser has no service workers'],
  epic: 'onboarding',
  tags: ['copy'],
  priority: 'low',
  blockedBy: ['offlineBadge'],
  estimate: 'S',
  own: null,
}

const FIRST = [
  localStore,
  connection,
  appShell,
  offlineQueue,
  offlineBadge,
  pinNotebooks,
  syncEngineWithConflicts,
  tourStep,
]
/** The tickets that were approved, in the order they were created in. */
export const PROPOSED = [
  localStore,
  connection,
  appShell,
  offlineQueue,
  offlineBadge,
  pinNotebooks,
  syncEngine,
  conflicts,
  tourStep,
]

const ownDescription = ({ text, steps }: Proposed) => `${text}\n\n${steps.map((step) => `- [ ] ${step}`).join('\n')}`

/** A ticket's description as approving the plan writes it: with its blockers' numbers and a link to the plan. */
export const plannedDescription = (ticket: Proposed) =>
  [
    ownDescription(ticket),
    ticket.blockedBy && `Blocked by ${ticket.blockedBy.map((key) => `#${NUMBERS[key]}`).join(', ')}`,
    `Part of plan [P1: ${PLAN_TITLE}](${planUrl(BOARD, PLAN)}).`,
  ]
    .filter(Boolean)
    .join('\n\n')

const proposal = (tickets: Proposed[], questions: string[]): PlanProposal => ({
  epics: [
    {
      key: 'offline',
      title: 'Offline mode',
      description: 'Read and edit notes without a connection, and sync them later.',
      color: 'teal',
    },
    { key: 'onboarding', title: 'Onboarding', description: 'The first ten minutes with Lumen.', color: 'orange' },
  ],
  tags: [{ name: 'sync', color: 'blue' }],
  tickets: tickets.map((ticket) => ({
    key: TICKETS[ticket.key],
    title: ticket.title,
    description: ownDescription(ticket),
    priority: ticket.priority ?? 'none',
    tags: ticket.tags ?? [],
    epic: ticket.epic,
    parent: null,
    blockedBy: (ticket.blockedBy ?? []).map((key) => TICKETS[key]),
    estimate: ticket.estimate,
    agentModel: ticket.own && WORKERS[ticket.own].model,
    agentEffort: ticket.own && WORKERS[ticket.own].effort,
    repeat: null,
  })),
  questions,
})

const ENGINE_AND_CONFLICTS =
  '3. **One sync engine.** `src/sync/engine.ts` empties the queue, then pulls everything after the last cursor. When a note changed on both sides it merges by paragraph, and asks which version to keep if the same paragraph changed twice.'
const ENGINE_ONLY =
  '3. **One sync engine.** `src/sync/engine.ts` empties the queue, then pulls everything after the last cursor. It hands a note that changed on both sides to `resolveConflict()` and knows nothing more about it.'
const CONFLICTS_ONLY =
  '4. **Conflicts on their own.** `src/sync/merge.ts` merges by paragraph, and a dialog asks when the same paragraph changed twice. It can be built and reviewed without the engine, on two versions of a note.'

const writeUp = (approach: string[], files: string[], notes: string[]) => `## Where we are

\`src/store/notes.ts\` sends a request for every read and every save. Without a connection the editor opens blank, and what was typed during a drop is gone once the tab closes.

## Approach

1. **The local copy comes first.** Notes live in IndexedDB, behind the functions the app calls today. The server is something we sync with, not something we wait for.
2. **A queue of edits.** Each save is also queued in \`src/sync/queue.ts\`. The queue survives a reload and is sent in order.
${approach.join('\n')}

## What changes

| Part | Files | Change |
| --- | --- | --- |
| Store | \`src/store/notes.ts\`, \`src/store/indexeddb.ts\` | Reads and saves go to the local copy |
| Sync | ${files.map((file) => `\`src/sync/${file}\``).join(', ')} | New |
| App shell | \`src/app/service-worker.ts\` | New: the app starts without a connection |
| Editor | \`src/editor/Toolbar.tsx\` | Says when a note is only on this device |

## Order

The store, the connection check and the app shell don't touch each other, so they go first and at the same time. The queue needs the store, and the engine needs the queue.

## Risks

- A browser may clear IndexedDB when the disk is nearly full. We ask for persistent storage as soon as a notebook is kept offline.
- Two tabs could send the same queue. A Web Lock lets only one of them sync.
${notes.join('\n')}

## Not in this plan

Images, and edits to shared notebooks. Both stay online only, and the badge says so.`

const FIRST_BODY = writeUp([ENGINE_AND_CONFLICTS], ['connection.ts', 'queue.ts', 'engine.ts'], [])
const SECOND_BODY = writeUp(
  [ENGINE_ONLY, CONFLICTS_ONLY],
  ['connection.ts', 'queue.ts', 'engine.ts', 'merge.ts'],
  ['- A note deleted on one device and edited offline on another comes back with the edit. Losing text is worse.'],
)

const lineOf = (body: string, line: string) => body.split('\n').indexOf(line) + 1

/** What drafting and revising the plan used. Runs on a plan belong to no ticket. */
const PLAN_RUNS = [
  { at: PLAN_TIMES.drafted, cost: 0.74 },
  { at: PLAN_TIMES.revised, cost: 0.29 },
]

export const planUsage = (now: number): UsageEntry[] =>
  PLAN_RUNS.filter(({ at }) => at <= now).map(({ at, cost }) => {
    const seed = `${PLAN} ${at}`
    return usageEntry('opus', exactCost(cost, seed), seed, { at, ticketId: null, boardId: BOARD, source: null })
  })

/**
 * The plan at a minute of the story: drafted, commented on, revised and approved. Null before it was made. `done` is
 * how many of its tickets are finished.
 */
export function planAt(now: number, iso: (at: number) => string, done: number): PlanDetail | null {
  const at = PLAN_TIMES
  if (now < at.created) return null
  const approved = now >= at.approved
  const revisions: PlanRevision[] = []
  if (now >= at.drafted) {
    revisions.push(
      planRevision({
        number: 1,
        author: PLANNER,
        body: FIRST_BODY,
        proposal: proposal(FIRST, [
          'A note is deleted on one device and edited offline on another. Should it come back? The plan assumes it does, with the edit.',
        ]),
        summary: 'First draft: 8 tickets in 3 waves.',
        createdAt: iso(at.drafted),
      }),
    )
  }
  if (now >= at.revised) {
    revisions.push(
      planRevision({
        number: 2,
        author: PLANNER,
        body: SECOND_BODY,
        proposal: proposal(PROPOSED, []),
        summary: 'Conflict handling is a ticket of its own, beside the sync engine. Still 3 waves.',
        createdAt: iso(at.revised),
      }),
    )
  }

  const comments: PlanComment[] = []
  if (now >= at.commented) {
    const line = lineOf(FIRST_BODY, ENGINE_AND_CONFLICTS)
    comments.push(
      planComment({
        id: 'plan-comment-1',
        planId: PLAN,
        revision: 1,
        author: PERSON,
        body: 'Split conflict handling into its own ticket. The engine is big enough without it, and I want to review that dialog on its own.',
        anchor: { startLine: line, endLine: line, quote: ENGINE_AND_CONFLICTS },
        createdAt: iso(at.commented),
      }),
    )
  }
  if (now >= at.revised) {
    comments.push(
      planComment({
        id: 'plan-comment-2',
        planId: PLAN,
        revision: 2,
        parentId: 'plan-comment-1',
        author: PLANNER,
        body: `Done in revision 2: “${conflicts.title}” is its own ticket. It waits for the queue, like the engine, so the two run side by side and there are still 3 waves. The engine only calls \`resolveConflict()\`.\n\nI also wrote my question down as an assumption, under Risks.`,
        createdAt: iso(at.revised),
      }),
    )
  }

  const drafting = now >= at.drafting && now < at.drafted
  const revising = now >= at.revising && now < at.revised
  const startedAt = drafting ? at.drafting : at.revising
  const usage = planUsage(now)
  const updatedAt = Object.values(at).findLast((time) => time <= now) ?? at.created
  return planDetail({
    id: PLAN,
    boardId: BOARD,
    number: 1,
    title: PLAN_TITLE,
    goal: GOAL,
    status: approved ? 'applied' : now < at.drafted ? 'drafting' : revising ? 'revising' : 'review',
    granularity: 'balanced',
    targetColumnId: `${BOARD}-todo`,
    createdBy: PERSON,
    revisions,
    comments,
    feedback: revising ? comments : [],
    run:
      drafting || revising
        ? {
            agent: PLANNER,
            startedAt: iso(startedAt),
            seenAt: iso(now),
            step: drafting ? 'Read: src/store/notes.ts' : 'Read: src/sync/README.md',
            tokens: Math.round(86_400 * (now - startedAt) + 9_310),
            stopRequested: null,
          }
        : null,
    approvedBy: approved ? PERSON : null,
    approvedAt: approved ? iso(at.approved) : null,
    progress: approved ? { done, total: PROPOSED.length } : null,
    usage: {
      runs: usage.length,
      tokens: usage.reduce(
        (sum, run) => sum + run.inputTokens + run.outputTokens + run.cacheReadTokens + run.cacheWriteTokens,
        0,
      ),
      costUsd: usage.length ? usage.reduce((sum, run) => sum + run.costUsd, 0) : null,
    },
    tickets: approved
      ? PROPOSED.map(({ key }) => ({ key: TICKETS[key], ticketId: TICKETS[key], number: NUMBERS[key] }))
      : [],
    createdAt: iso(at.created),
    updatedAt: iso(updatedAt),
  })
}
