import { useLayoutEffect, useRef, useState } from 'react'
import type { PlanComment, PlanDetail } from '@shared/domain'
import { useLoading } from '../../stage/clock'
import type { Target } from '../../frame/targets'
import type { useFrameHandle } from '../../frame/use-frame-handle'
import { boardDetail } from '../../mock/builders'
import type { Handlers } from '../../mock/router'
import { withBoard, type DemoWorld } from '../../mock/world'
import { space } from '../../stage/tokens'
import { BOARD, NUMBERS, PLAN, TICKETS } from '../../story/ids'
import { PLAN_TIMES } from '../../story/plan'
import { storyWorld, storyWorldAt } from '../../story/world'

/*
 * What both cuts of the scene share: the worlds of the plan as Maya reviews it, what her comment, her feedback and her
 * approval do to them, and the targets. The scene opens on the story a little before Maya's comment (revision 1, in
 * review), and ends on the story at `planned`, its tickets in Todo: in the long cut less the one she leaves out.
 */

export const PLAN_ROUTE = `/b/${BOARD}/plans/${PLAN}`
export const BOARD_ROUTE = `/b/${BOARD}`

/** The comment the long cut types, the start of the one the story has. */
export const COMMENT = 'Split conflict handling into its own ticket.'

/** The ticket the long cut leaves out in the approval dialog: the tour's step, which no other ticket waits for. */
export const LEFT_OUT = { key: TICKETS.tourStep, id: TICKETS.tourStep, number: NUMBERS.tourStep } as const

/** The story's minutes the scene shows: before the comment, while the agent revises, revision 2 in review. */
const OPENING = PLAN_TIMES.commented - 0.4
const REVISING = PLAN_TIMES.revising + 0.2
const REVISED = PLAN_TIMES.revised + 0.6

/** The stage px at the bottom of the safe area that the camera leaves to the captions: what a beat is about is above. */
export const CAMERA_ROOM = { long: space(31), short: space(36) } as const

/** The first line of the write-up's block about the sync engine, the one Maya comments on, in revision 1. */
function engineLine(world: DemoWorld): number {
  const body = world.planDetails![PLAN].revisions[0].body
  const line = body.split('\n').findIndex((text) => text.startsWith('3. **One sync engine.**'))
  if (line < 0) throw new Error('10-plan-review: no sync engine in the write-up')
  return line + 1
}

export const targets = {
  /** The write-up's block about the sync engine, and its + (shown by `showPlus`: the app shows it on hover only). */
  block: (line: number) => `[data-block-start="${line}"]`,
  plus: (line: number) => `[data-block-start="${line}"] button[aria-label^="Comment on line"]`,
  composer: { role: 'textbox', name: 'Comment' },
  addComment: { role: 'button', name: 'Add comment' },
  /** The header's button, then the popover's. */
  sendFeedback: 'header button:has(svg.lucide-send)',
  sendInPopover: '[data-radix-popper-content-wrapper] button:has(svg.lucide-send)',
  popover: '[data-radix-popper-content-wrapper]',
  header: 'main > header',
  approve: { role: 'button', name: 'Approve' },
  changesTab: 'nav[aria-label="Plan"] button:nth-child(3)',
  dialog: { role: 'dialog' },
  confirm: { role: 'button', name: 'Approve and create' },
  /** The row of a ticket in the approval dialog, by its place in the list (from 1); a click on it toggles its box. */
  row: (place: number) => `[role="dialog"] ul > li:nth-child(${place}) label`,
  todo: 'section[aria-label="Todo"]',
  epicBar: '[aria-label="Epics"]',
  /** The Changes tab's list of tickets added, dropped and changed. */
  ticketChanges: 'main section:has(> h3)',
  /** The board's plans lane, and its fold of approved plans. */
  plansLane: 'section[aria-label="Plans"]',
  closedPlans: { text: 'Approved and discarded' },
  planCard: 'section[aria-label="Plans"] a[href*="/plans/"]',
} as const

/** The world as the scene opens: the story before Maya's comment, with the line of the block she comments on. */
export function openingWorld(): DemoWorld {
  return storyWorldAt(OPENING)
}

export const ENGINE_LINE = engineLine(storyWorldAt(OPENING))

/** Changes the plan, in its detail and in the board's list of plans. */
function changePlan(world: DemoWorld, change: (plan: PlanDetail) => PlanDetail): DemoWorld {
  const plan = change(world.planDetails![PLAN])
  const { revisions: _r, comments: _c, feedback: _f, tickets: _t, ...listed } = plan
  return { ...world, planDetails: { ...world.planDetails, [PLAN]: plan }, plans: { ...world.plans, [BOARD]: [listed] } }
}

/** Maya's comment as a draft: the story's, made on this frame and with the words the scene typed. */
const draftOf = (body: string): PlanComment => {
  const sent = storyWorldAt(PLAN_TIMES.commented + 0.1).planDetails![PLAN].comments[0]
  return { ...sent, body, pending: true, submittedAt: null }
}

/** The plan's tickets on the board at `planned`, in the order they were created. */
const planTicketIds = (world: DemoWorld) =>
  world.planDetails![PLAN].tickets.flatMap(({ ticketId }) => (ticketId ? [ticketId] : []))

/**
 * The story at `planned`, less the tickets left out of the approval: they are not on the board, not among the plan's
 * created tickets and not in its progress.
 */
export function plannedWorld(leftOut: readonly string[]): DemoWorld {
  const world = storyWorld('planned')
  if (leftOut.length === 0) return world
  const detail = world.boardDetails![BOARD]
  const tickets = detail.tickets.filter((ticket) => !leftOut.includes(ticket.id))
  const activity = Object.fromEntries(Object.entries(world.activity ?? {}).filter(([id]) => !leftOut.includes(id)))
  const next = { ...withBoard(world, boardDetail({ ...detail, tickets })), activity }
  return changePlan(next, (plan) => ({
    ...plan,
    tickets: plan.tickets.filter(({ ticketId }) => !ticketId || !leftOut.includes(ticketId)),
    progress: plan.progress && { ...plan.progress, total: plan.progress.total - leftOut.length },
  }))
}

/** How many of the plan's tickets the board shows at the end. */
export const createdCount = (leftOut: readonly string[]) => planTicketIds(plannedWorld(leftOut)).length

/**
 * The end's world with only the first `shown` of the plan's tickets on the board, and the epics approving made only once
 * one of them is: the cards land a few at a time after the cut.
 */
export function landing(leftOut: readonly string[], shown: number) {
  const before = new Set(openingWorld().boardDetails![BOARD].epics.map((epic) => epic.id))
  return (): DemoWorld => {
    const world = plannedWorld(leftOut)
    const hidden = new Set(planTicketIds(world).slice(shown))
    const detail = world.boardDetails![BOARD]
    const epics = shown > 0 ? detail.epics : detail.epics.filter((epic) => before.has(epic.id))
    const tickets = detail.tickets.filter((ticket) => !hidden.has(ticket.id))
    return withBoard(world, boardDetail({ ...detail, epics, tickets }))
  }
}

/** The agent takes up the feedback: the story while it revises. */
export const revising = (): DemoWorld => storyWorldAt(REVISING)

/** Revision 2 is in, with the agent's reply in the thread. */
export const revised = (): DemoWorld => storyWorldAt(REVISED)

/**
 * Answers to the scene's writes, as the server gives them. The comment is a draft until the feedback is sent; sending it
 * starts the agent's revision; approving applies the plan (`approvedWorld` gives the board it leaves: the long cut lets
 * the cards land after the cut, so approving there changes only the plan).
 */
export function makeHandlers(approvedWorld: (leftOut: string[]) => DemoWorld): Handlers {
  return {
    'POST /plans/:id/comments': ({ params, body, update }) => {
      if (params.id !== PLAN) return { status: 404 }
      const comment = draftOf(String((body as { body?: string } | undefined)?.body ?? COMMENT))
      update((world) => changePlan(world, (plan) => ({ ...plan, comments: [...plan.comments, comment] })))
      return { status: 201, json: comment }
    },
    'POST /plans/:id/feedback': ({ params, update }) => {
      if (params.id !== PLAN) return { status: 404 }
      const next = revising()
      update(() => next)
      return { status: 200, json: next.planDetails![PLAN] }
    },
    'POST /plans/:id/approve': ({ params, body, update }) => {
      if (params.id !== PLAN) return { status: 404 }
      const leftOut = (body as { exclude?: string[] } | undefined)?.exclude ?? []
      const next = approvedWorld(leftOut)
      update(() => next)
      return { status: 200, json: plannedWorld(leftOut).planDetails![PLAN] }
    },
  }
}

/** Where the left-out ticket is in revision 2's list of tickets, from 1. */
export const LEFT_OUT_PLACE =
  revised().planDetails![PLAN].revisions[1].proposal.tickets.findIndex(({ key }) => key === LEFT_OUT.key) + 1

type Handle = ReturnType<typeof useFrameHandle>

/** The document of the app in the frame with this id. */
const appDocument = (id: string) =>
  document.querySelector<HTMLIFrameElement>(`[data-app-frame="${id}"] iframe`)?.contentDocument ?? null

const PLUS_STYLE = 'scene-10-plus'

/**
 * Shows the + of a block of the write-up, and the block's hover colour, as the app does under the mouse: the app shows
 * them with a CSS `:hover`, which only follows the real mouse (see the frame's README), so the scene sets the style the
 * hover would. `line` null takes it away again.
 */
export function showPlus(id: string, line: number | null) {
  const doc = appDocument(id)
  if (!doc) return
  doc.getElementById(PLUS_STYLE)?.remove()
  if (line === null) return
  const style = doc.createElement('style')
  style.id = PLUS_STYLE
  const block = `[data-block-start="${line}"]`
  style.textContent = `${block} > div:first-child > span { display: none } ${block} > div:first-child > button { display: grid }`
  doc.head.append(style)
}

/**
 * Holds the scene at its frame 0 until `target` is in the app, then does `prepare`, and lets it go once `done` is in the
 * app too: what the frame shows from its first picture on (the write-up scrolled to the block Maya comments on, the
 * board's approved plans unfolded). The frame's handle renders the scene again on every change of the app's page, so
 * this needs no timer.
 */
export function usePrepared(app: Handle, target: Target, prepare: () => void, done: () => boolean) {
  const [state] = useState(() => {
    let resolve!: () => void
    const promise = new Promise<void>((onResolve) => (resolve = onResolve))
    return { promise, resolve }
  })
  const prepared = useRef(false)
  useLoading(state.promise)
  useLayoutEffect(() => {
    if (!prepared.current && app.rectInFrame(target)) {
      prepared.current = true
      prepare()
    }
    if (prepared.current && done()) state.resolve()
  })
}
