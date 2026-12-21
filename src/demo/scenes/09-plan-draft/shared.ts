import type { Plan, PlanDetail, PlanRun } from '@shared/domain'
import { planUrl } from '@shared/plans'
import { ago } from '../../mock/builders'
import type { Handlers } from '../../mock/router'
import type { DemoWorld } from '../../mock/world'
import type { Rect } from '../../frame/camera'
import { space } from '../../stage/tokens'
import { BOARD, PLAN, TICKETS } from '../../story/ids'
import { planAt, PLAN_TIMES } from '../../story/plan'
import { storyWorld } from '../../story/world'

/*
 * What both cuts of the scene share: the world, what creating the plan does to it, the draft arriving, and the targets.
 * The scene opens on the story at `empty`, the board before the plan, with no plans lane yet.
 */

/** What Maya types into the plan form. */
export const PLAN_TITLE = 'Offline mode'
export const GOAL = 'Offline mode: notes work without a connection and sync later.'

/** The plan's page, on its Tickets tab. */
export const TICKETS_ROUTE = `${planUrl(BOARD, PLAN)}/tickets`

/** The story's world at `empty`: the board before the plan. */
export const openingWorld = (): DemoWorld => storyWorld('empty')

/** The story's plan at a minute of its clock, with that minute as now. */
const storyPlan = (minute: number): PlanDetail => {
  const plan = planAt(minute, (at) => ago({ minutes: minute - at }), 0)
  if (!plan) throw new Error(`09-plan-draft: no plan at minute ${minute}`)
  return plan
}

/** A plan as the board's list of them has it: without what only its own page shows. */
function listed(detail: PlanDetail): Plan {
  const { revisions: _revisions, comments: _comments, feedback: _feedback, tickets: _tickets, ...plan } = detail
  return plan
}

const withPlan = (world: DemoWorld, plan: PlanDetail): DemoWorld => ({
  ...world,
  plans: { ...world.plans, [BOARD]: [listed(plan)] },
  planDetails: { ...world.planDetails, [PLAN]: plan },
})

/**
 * What the drafting run says it is doing, step by step, with the tokens it has used by then. The first is what the
 * plan starts with; the board's lane shows each on the plan's card.
 */
export const DRAFT_STEPS = [
  { step: 'Read: src/sync/README.md', tokens: 9_310 },
  { step: 'Drafting tickets', tokens: 41_870 },
] as const

/** The plan as it is created: drafting, its run on its first step. */
const drafting = (): PlanDetail => {
  const plan = storyPlan(PLAN_TIMES.drafting)
  return { ...plan, run: { ...(plan.run as PlanRun), ...DRAFT_STEPS[0] } }
}

/** The drafting run on to step `index` of `DRAFT_STEPS`, with a fresh heartbeat and the same start. */
export const draftStep =
  (index: number) =>
  (world: DemoWorld): DemoWorld => {
    const plan = world.planDetails![PLAN]
    return withPlan(world, { ...plan, run: { ...plan.run!, ...DRAFT_STEPS[index], seenAt: ago({}) } })
  }

/** The draft arrives: revision 1, ready for review. */
export const drafted = (world: DemoWorld): DemoWorld => withPlan(world, storyPlan(PLAN_TIMES.drafted))

/** The world with the plan drafted already: what the short cut's plan page opens on. */
export const draftedWorld = (): DemoWorld => drafted(openingWorld())

/**
 * The answer to creating the plan. The server adds it as drafting and answers with it; the app then opens the plan's
 * page. The scene wants the board to stay, with the plan arriving in its lane, so the answer's id leads the app's
 * `planUrl` back to the board: `/b/lumen/plans/../../lumen` is `/b/lumen`. The board's lane links to the real plan.
 */
export const handlers: Handlers = {
  'POST /boards/:boardId/plans': ({ params, update }) => {
    if (params.boardId !== BOARD) return { status: 404 }
    const plan = drafting()
    update((current) => withPlan(current, plan))
    return { status: 201, json: { ...listed(plan), id: `../../${BOARD}` } }
  },
}

/** A ticket of the plan on its Tickets tab: the app's `planTicketElementId`, by the ticket's key. */
function planTicketElementId(key: string) {
  return `plan-ticket-${key}`
}

/** The first epic's group on the plan's Tickets tab. */
const FIRST_EPIC = `section:has(> ul > #${planTicketElementId(TICKETS.localStore)})`

export const targets = {
  dialog: { role: 'dialog' },
  title: 'input[aria-label="Title"]',
  goal: 'textarea[aria-label="Goal"]',
  start: { role: 'button', name: 'Start planning' },
  lane: 'section[aria-label="Plans"]',
  planCard: 'section[aria-label="Plans"] a',
  todo: 'section[aria-label="Todo"]',
  backlog: 'section[aria-label="Backlog"]',
  /** On the plan's Tickets tab: the first epic's name and count, in the heading over the local store's ticket. */
  epicName: `${FIRST_EPIC} > header > span:first-child`,
  epicCount: `${FIRST_EPIC} > header > .tabular-nums`,
  row: (key: string) => `#${planTicketElementId(key)}`,
  /** A ticket's checklist, in its description once it is open. */
  checklist: (key: string) => `#${planTicketElementId(key)} ul`,
  open: (key: string) => `#${planTicketElementId(key)} button[aria-label="Show description"]`,
  model: (key: string) => `#${planTicketElementId(key)} [title="The model and effort its agent works it with"]`,
  blockers: (key: string) => `#${planTicketElementId(key)} .text-amber-700`,
  /** The proposal's numbers, at the top of the tab, by their hints. */
  epicsStat: 'div[title^="Epics with"]',
  wavesStat: 'div[title^="Rounds of work"]',
} as const

/** The stage px at the bottom of the safe area that the camera leaves to the captions: what a beat is about is above. */
export const CAMERA_ROOM = { long: space(31), short: space(36) } as const

/** The top of a rectangle, `height` px of it. */
export const topOf = (rect: Rect, height: number): Rect => ({ ...rect, height: Math.min(rect.height, height) })
