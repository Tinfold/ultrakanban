import type { MergeRun, MergeRunStep, Ticket } from '@shared/domain'
import type { Rect } from '../../frame/camera'
import type { useFrameHandle } from '../../frame/use-frame-handle'
import { ago, boardDetail, commentEntry } from '../../mock/builders'
import type { Handlers } from '../../mock/router'
import { withBoard, type DemoWorld } from '../../mock/world'
import { space } from '../../stage/tokens'
import { BOARD, NUMBERS, PERSON, TICKETS } from '../../story/ids'
import { columnId, storyWorld } from '../../story/world'

/*
 * What both cuts of the scene share: the world, what merging all and fixing the conflicts do to it, and the targets.
 * The scene opens on the story at `review`, with four pull requests in Review: #70 is stacked on #71 and waits for it,
 * #68 waits for its checks, #69 has merge conflicts. The story's merge plan has the order the server works out: #71,
 * #68, #70 after #71, which it builds on, and #69 skipped.
 */

/** The four cards in Review, top to bottom. */
export const REVIEW = {
  stacked: NUMBERS.syncEngine,
  base: NUMBERS.conflicts,
  checks: NUMBERS.offlineBadge,
  conflicting: NUMBERS.pinNotebooks,
} as const

/** The plan's order: the tickets that merge, one a beat. */
export const MERGE_ORDER = [TICKETS.conflicts, TICKETS.offlineBadge, TICKETS.syncEngine] as const

/** The one that stays, with its conflicts. */
export const CONFLICTING = { id: TICKETS.pinNotebooks, number: NUMBERS.pinNotebooks } as const

const DONE_COLUMN = columnId(BOARD, 'Done')

const header = (column: string) => `section[aria-label="${column}"] > :first-child`

export const targets = {
  review: 'section[aria-label="Review"]',
  reviewHeader: header('Review'),
  done: 'section[aria-label="Done"]',
  doneHeader: header('Done'),
  card: (number: number) => ({ ticket: number }),
  /** A card's auto-merge hint, by its reason. */
  hint: (number: number, reason: string) => ({ ticket: number, text: reason }),
  mergeAll: { role: 'button', name: 'Merge all pull requests' },
  fix: { role: 'button', name: 'Ask the agent to fix the merge conflicts of 1 ticket' },
  dialog: { role: 'dialog' },
  /** The dialog's list of the plan. */
  steps: '[role="dialog"] ol',
  confirm: { role: 'button', name: 'Merge 3 pull requests' },
} as const

/** The stage px at the bottom of the safe area that the camera leaves to the captions and the scene's scrim. */
export const CAMERA_ROOM = { long: space(31), short: space(36) } as const

/** The story at `review`. */
export const openingWorld = (): DemoWorld => storyWorld('review')

const ticketOf = (world: DemoWorld, id: string) => {
  const ticket = world.boardDetails![BOARD].tickets.find((other) => other.id === id)
  if (!ticket) throw new Error(`08-merge: no ticket ${id}`)
  return ticket
}

/**
 * Changes one ticket of the Lumen board, with everything the board counts worked out again. A ticket that changes
 * column goes to the top of its new one, as the newest card in Done is.
 */
function changeTicket(world: DemoWorld, id: string, change: (ticket: Ticket) => Ticket): DemoWorld {
  const detail = world.boardDetails![BOARD]
  const ticket = ticketOf(world, id)
  const changed = change(ticket)
  let tickets = detail.tickets.map((other) => (other === ticket ? changed : other))
  if (changed.columnId !== ticket.columnId) {
    const rest = detail.tickets.filter((other) => other !== ticket)
    const first = rest.findIndex((other) => other.columnId === changed.columnId)
    tickets = first < 0 ? [...rest, changed] : [...rest.slice(0, first), changed, ...rest.slice(first)]
  }
  return withBoard(world, boardDetail({ ...detail, tickets }))
}

const RUN_ID = 'merge-run-offline'

/** The merge run, with the first `handled` steps of the plan done and the next one merging. */
function mergeRun(world: DemoWorld, handled: number): MergeRun {
  const plan = world.mergePlans![BOARD]
  // The skipped one is handled when the run comes to it, in the plan's order.
  let merges = 0
  const steps = plan.items.map((item): MergeRunStep => {
    if (item.skip) {
      const reached = handled >= merges
      return { ...item, status: reached ? 'skipped' : 'pending', message: reached ? item.skip : null }
    }
    const index = merges++
    const status = index < handled ? 'merged' : index === handled ? 'merging' : 'pending'
    return { ...item, status, message: null }
  })
  const finished = handled === MERGE_ORDER.length
  return {
    id: RUN_ID,
    boardId: BOARD,
    actor: PERSON,
    method: 'squash',
    status: finished ? 'finished' : 'running',
    startedAt: world.mergeRuns?.[BOARD]?.startedAt ?? ago({}),
    finishedAt: finished ? ago({}) : null,
    steps,
  }
}

const withRun = (world: DemoWorld, run: MergeRun): DemoWorld => ({
  ...world,
  mergeRuns: { ...world.mergeRuns, [BOARD]: run },
})

/** The merge run's next pull request is merged: its card goes to the top of Done. */
export const merged = (count: number) => (world: DemoWorld) => {
  const id = MERGE_ORDER[count - 1]
  const next = changeTicket(world, id, (ticket) => ({
    ...ticket,
    columnId: DONE_COLUMN,
    movedAt: ago({}),
    autoMergeWait: null,
    pullRequest: ticket.pullRequest && { ...ticket.pullRequest, state: 'merged', conflicts: false, checkedAt: ago({}) },
  }))
  return withRun(next, mergeRun(next, count))
}

/** The agent's run on the conflicting ticket, a moment after the comment: it rebases. */
export const fixRun = (world: DemoWorld) =>
  changeTicket(world, CONFLICTING.id, (ticket) => ({
    ...ticket,
    run: {
      startedAt: ago({}),
      seenAt: ago({}),
      stopRequested: null,
      step: 'Bash: git rebase origin/main',
      tokens: 3_420,
    },
  }))

/** The comment the server leaves on a ticket whose conflicts are to be fixed (`FIX_CONFLICTS_COMMENT`). */
const FIX_COMMENT =
  'The pull request has merge conflicts with its base branch. Please fix them: rebase the pull request’s branch ' +
  'onto the base branch instead of merging it in, resolve each conflict keeping both sides’ changes, and push with ' +
  '--force-with-lease.'

const commented = (world: DemoWorld): DemoWorld => {
  const next = changeTicket(world, CONFLICTING.id, (ticket) => ({ ...ticket, commentCount: ticket.commentCount + 1 }))
  const entry = commentEntry({ ticketId: CONFLICTING.id, actor: PERSON, body: FIX_COMMENT, createdAt: ago({}) })
  const activity = next.activity?.[CONFLICTING.id] ?? []
  return { ...next, activity: { ...next.activity, [CONFLICTING.id]: [...activity, entry] } }
}

/** Answers to the writes of the scene: starting the merge run, and asking for the conflicts to be fixed. */
export const handlers: Handlers = {
  'POST /boards/:boardId/merge-run': ({ params, world, update }) => {
    if (params.boardId !== BOARD) return { status: 404 }
    const run = mergeRun(world, 0)
    update((current) => withRun(current, run))
    return { status: 200, json: run }
  },
  'POST /boards/:boardId/fix-conflicts': ({ params, world, update }) => {
    if (params.boardId !== BOARD) return { status: 404 }
    update(commented)
    const ticket = ticketOf(world, CONFLICTING.id)
    return { status: 200, json: { tickets: [{ ...ticket, commentCount: ticket.commentCount + 1 }] } }
  },
}

type Handle = ReturnType<typeof useFrameHandle>

/** How much of Review and Done a shot of both shows, from their tops, in the app's px: four cards. */
const COLUMN_TOP = 520

/** Review and Done side by side, from their tops, in the frame's px: where the cards are seen to go. */
export function columnsShot(app: Handle): Rect | null {
  const review = app.rectInFrame(targets.review)
  const done = app.rectInFrame(targets.done)
  if (!review || !done) return null
  return { ...review, width: done.x + done.width - review.x, height: Math.min(review.height, COLUMN_TOP) }
}
