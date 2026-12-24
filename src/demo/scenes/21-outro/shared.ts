import type { Plan, PlanDetail, Ticket } from '@shared/domain'
import type { Rect } from '../../frame/camera'
import { ago, boardDetail } from '../../mock/builders'
import { withBoard, type DemoWorld } from '../../mock/world'
import { BOARD, NUMBERS, PLAN, TICKETS } from '../../story/ids'
import { planAt, PLAN_TIMES } from '../../story/plan'
import { columnId, storyWorld } from '../../story/world'

/*
 * What both cuts of the scene share: the world, the one change it makes (the tour's pull request is merged), the
 * targets, the music credit and the layers' windows. The scene opens on the story at `shipped`: a plan in its lane, a
 * card running (#73) and a card in Review that is about to be merged (#72).
 */

/** The three crops under the three title cards: the plan's lane, a running card, a card that is merged. */
export const MERGING = { id: TICKETS.tourStep, number: NUMBERS.tourStep } as const
export const RUNNING = { number: NUMBERS.evictNotes } as const

const DONE_COLUMN = columnId(BOARD, 'Done')

/** The story at `shipped`. */
export const openingWorld = (): DemoWorld => storyWorld('shipped')

/**
 * The story at `shipped`, with its plan back in the lane as it was when Maya came to approve it: the revised plan, two
 * minutes old. At `shipped` the plan is approved and the lane only says "Approved and discarded (1)".
 */
export const planWorld = (): DemoWorld => {
  const world = openingWorld()
  const minute = PLAN_TIMES.revised + 2
  const detail: PlanDetail | null = planAt(minute, (at) => ago({ minutes: minute - at }), 0)
  if (!detail) throw new Error('21-outro: no plan to show')
  const { revisions: _revisions, comments: _comments, feedback: _feedback, tickets: _tickets, ...listed } = detail
  const plan: Plan = listed
  return {
    ...world,
    plans: { ...world.plans, [BOARD]: [plan] },
    planDetails: { ...world.planDetails, [PLAN]: detail },
  }
}

/** The tour's pull request is merged: its card goes to the top of Done, as the newest card there does. */
export const merged = (world: DemoWorld): DemoWorld => {
  const detail = world.boardDetails![BOARD]
  const ticket = detail.tickets.find((other) => other.id === MERGING.id)
  if (!ticket) throw new Error(`21-outro: no ticket ${MERGING.id}`)
  const changed: Ticket = {
    ...ticket,
    columnId: DONE_COLUMN,
    movedAt: ago({}),
    autoMergeWait: null,
    pullRequest: ticket.pullRequest && { ...ticket.pullRequest, state: 'merged', conflicts: false, checkedAt: ago({}) },
  }
  const rest = detail.tickets.filter((other) => other !== ticket)
  const first = rest.findIndex((other) => other.columnId === DONE_COLUMN)
  const tickets = first < 0 ? [...rest, changed] : [...rest.slice(0, first), changed, ...rest.slice(first)]
  return withBoard(world, boardDetail({ ...detail, tickets }))
}

const header = (column: string) => `section[aria-label="${column}"] > :first-child`

export const targets = {
  lane: 'section[aria-label="Plans"]',
  planCard: 'section[aria-label="Plans"] a',
  inProgress: 'section[aria-label="In Progress"]',
  inProgressHeader: header('In Progress'),
  review: 'section[aria-label="Review"]',
  done: 'section[aria-label="Done"]',
  doneHeader: header('Done'),
  running: { ticket: RUNNING.number },
  /** The running card's run line: "Running 8m · 634.8K tokens". */
  runLine: { ticket: RUNNING.number, text: 'Running' },
  merging: { ticket: MERGING.number },
} as const

/** How much of a column a shot of it shows, from its top, in the app's px: its first cards. */
export const COLUMN_TOP = 380

export const topOf = (rect: Rect, height: number): Rect => ({ ...rect, height: Math.min(rect.height, height) })

/** The music's credit line, "Music: <title> by <artist> (<licence>)", or nothing while there is no `music.json`. */
const manifests = import.meta.glob<{ credit?: string }>('../../audio/music.json', { import: 'default', eager: true })
export const MUSIC_CREDIT: string | null = Object.values(manifests)[0]?.credit ?? null
