import type { PullRequest, Ticket } from '@shared/domain'
import type { Rect } from '../../frame/camera'
import { ago, boardDetail } from '../../mock/builders'
import { withBoard, type DemoWorld } from '../../mock/world'
import { space } from '../../stage/tokens'
import { BOARD, NUMBERS, TICKETS } from '../../story/ids'
import { columnId, storyWorldAt } from '../../story/world'

/*
 * What both cuts of the scene share: the world's changes and the targets. The scene follows #66 (the app shell) as the
 * story tells it: its run ends and its pull request opens with pending checks, the e2e check fails, the agent fixes it,
 * the checks pass and the pull request is merged. The story's own minutes are the source of every state, so the
 * pull request is the story's #463 and its excerpt is the story's.
 */

export const TICKET = { id: TICKETS.appShell, number: NUMBERS.appShell } as const

/** The story's minutes: the run of #66 is still going, and its pull request opens a few seconds after. */
const BEFORE = 61.8
const OPENED = 62.3
const FAILED = 66.6
const FIXED = 81

export const targets = {
  card: { ticket: TICKET.number },
  review: 'section[aria-label="Review"]',
  done: 'section[aria-label="Done"]',
  /** The name and count at the top of a column. */
  reviewHeader: 'section[aria-label="Review"] > :first-child',
  doneHeader: 'section[aria-label="Done"] > :first-child',
  dialog: { role: 'dialog' },
  /** The ticket's pull request field: the pull request, its checks and why they failed. */
  failing: 'ul[aria-label="Failing checks"]',
} as const

/** The stage px at the bottom of the safe area that the camera leaves to the captions: what a beat is about is above. */
export const CAMERA_ROOM = { long: space(31), short: space(36) } as const

/** The top of a rectangle, `height` px of it. */
export const topOf = (rect: Rect, height: number): Rect => ({ ...rect, height: Math.min(rect.height, height) })

const DONE = columnId(BOARD, 'Done')

const storyTicket = (minute: number): Ticket => {
  const found = storyWorldAt(minute).boardDetails![BOARD].tickets.find(({ id }) => id === TICKET.id)
  if (!found) throw new Error(`07-pull-request: no ticket ${TICKET.id} at minute ${minute}`)
  return found
}

/** Puts the scene's ticket on top of its column, with everything the board counts worked out again. */
function setTicket(world: DemoWorld, ticket: Ticket): DemoWorld {
  const detail = world.boardDetails![BOARD]
  const rest = detail.tickets.filter(({ id }) => id !== TICKET.id)
  // On top of its column, so that its card is the first thing there, in Review and in Done alike.
  const tickets = [ticket, ...rest]
  return withBoard(world, boardDetail({ ...detail, tickets }))
}

const current = (world: DemoWorld) => world.boardDetails![BOARD].tickets.find(({ id }) => id === TICKET.id)!

const withPullRequest = (ticket: Ticket, change: Partial<PullRequest>): Ticket => ({
  ...ticket,
  pullRequest: { ...ticket.pullRequest!, ...change, checkedAt: ago({}) },
})

/**
 * The story a minute before the pull request is opened: #66's run is about to end. Its card is on top of In Progress,
 * the column it is in, and the board has no pull request on it yet.
 */
export function openingWorld(): DemoWorld {
  const world = storyWorldAt(BEFORE)
  return setTicket(world, current(world))
}

/** The run ends and the pull request opens, in Review, with its checks pending: the story's minute 62.3. */
export const submit = (world: DemoWorld) =>
  setTicket(world, withPullRequest(storyTicket(OPENED), { checks: 'pending' }))

/**
 * The e2e check fails: the story's minute 66.6, with the excerpt cut down to what a person reads first. The ticket's
 * field shows it in a column 190 px wide and 112 px high, where the story's five long lines come out wrapped and
 * clipped before the reason.
 */
export const fail = (world: DemoWorld) => {
  const failed = storyTicket(FAILED)
  const [check] = failed.pullRequest!.failingChecks
  const failing = [{ ...check, excerpt: EXCERPT }]
  return setTicket(world, withPullRequest({ ...failed, run: null }, { checks: 'failing', failingChecks: failing }))
}

const EXCERPT = `✘ offline test
want All notes
got No internet
1 failed, 23 ok`

/** The agent picks it up again and pushes a fix, so the checks run anew. */
export const fix = (world: DemoWorld) =>
  setTicket(world, {
    ...withPullRequest(current(world), { checks: 'pending', failingChecks: [] }),
    run: {
      startedAt: ago({ minutes: 0.4 }),
      seenAt: ago({}),
      stopRequested: null,
      step: 'Fixing the failing test',
      tokens: 6_240,
    },
  })

/** The run has ended and the checks pass. */
export const pass = (world: DemoWorld) =>
  setTicket(world, withPullRequest({ ...storyTicket(FIXED), run: null }, { checks: 'passing', failingChecks: [] }))

/** The pull request is merged, and the card goes to Done by itself, as auto-merge does it. */
export const merge = (world: DemoWorld) =>
  setTicket(world, {
    ...withPullRequest(current(world), { state: 'merged', checks: 'passing', failingChecks: [] }),
    columnId: DONE,
    run: null,
    autoMergeWait: null,
    movedAt: ago({}),
  })

/** Where the card is when the scene begins in Review: for the short cut, which opens on a pull request already. */
export function reviewWorld(checks: 'pending' | 'passing'): DemoWorld {
  const world = openingWorld()
  const submitted = submit(world)
  return checks === 'pending' ? submitted : pass(submitted)
}
