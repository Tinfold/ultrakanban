import type { Ticket } from '@shared/domain'
import { storageKeys } from '@/lib/storage'
import { ago, boardDetail, pullRequest } from '../../mock/builders'
import { withBoard, type DemoWorld } from '../../mock/world'
import { WORKERS } from '../../story/log'
import { BOARD, NUMBERS } from '../../story/ids'
import { columnId, storyWorld } from '../../story/world'

/*
 * What both cuts of the scene share: the world's changes. The scene opens on the story at `planned` (the plan approved
 * a minute ago, its nine tickets in Todo, #62 being worked and #57 in review) and moves tickets from column to column
 * as the agents would: Todo, In Progress, Review, Done, and never past Review without a pull request.
 */

export type ColumnName = 'In Progress' | 'Review' | 'Done'

/** The agent that takes each ticket when it goes to In Progress, as the story's workers would be routed. */
const AGENTS: Record<number, string> = {
  [NUMBERS.localStore]: WORKERS.opus.name,
  [NUMBERS.connection]: WORKERS.sonnet.name,
  [NUMBERS.appShell]: WORKERS.sonnet.name,
}

/** What a run on a ticket says, as the agent loop writes it, when it has just started. */
const STEPS: Record<number, string> = {
  [NUMBERS.localStore]: 'Read: src/store/notes.ts',
  [NUMBERS.connection]: 'Read: src/sync/connection.ts',
  [NUMBERS.appShell]: 'Read: src/app/service-worker.ts',
}

export interface Hop {
  number: number
  to: ColumnName
}

/**
 * Twelve hops, in the order the story would have them, of the tickets that wait for nothing (the others show "Blocked by"). A ticket goes from Todo to In Progress (an agent takes it), to
 * Review (a pull request) and to Done, and none skips Review. Two run at a time, far fewer than the board's agents can. The short
 * cut shows the first ten.
 */
export const HOPS: readonly Hop[] = [
  { number: NUMBERS.appShell, to: 'In Progress' },
  { number: NUMBERS.pastedTables, to: 'Review' },
  { number: NUMBERS.localStore, to: 'In Progress' },
  { number: NUMBERS.invoiceDownload, to: 'Done' },
  { number: NUMBERS.appShell, to: 'Review' },
  { number: NUMBERS.connection, to: 'In Progress' },
  { number: NUMBERS.pastedTables, to: 'Done' },
  { number: NUMBERS.localStore, to: 'Review' },
  { number: NUMBERS.appShell, to: 'Done' },
  { number: NUMBERS.connection, to: 'Review' },
  { number: NUMBERS.localStore, to: 'Done' },
  { number: NUMBERS.connection, to: 'Done' },
]

/**
 * The frames of the hops after a start frame: one every 7 or 8 frames, so that every other one is on a beat (15
 * frames) when `start` is.
 */
export const hopFrames = (start: number, count: number): number[] =>
  Array.from({ length: count }, (_, i) => start + Math.ceil((i * 15) / 2))

/** The story at `planned`, as it is. */
export const openingWorld = (): DemoWorld => storyWorld('planned')

/**
 * A ticket goes to a column. It lands at the top of it, so that it is seen to arrive. In Progress gives it an agent and a
 * run that has just started; Review ends the run and has its pull request open, its checks passing; Done merges it.
 */
export const hop =
  ({ number, to }: Hop) =>
  (world: DemoWorld): DemoWorld => {
    const detail = world.boardDetails![BOARD]
    const ticket = detail.tickets.find((other) => other.number === number)
    if (!ticket) throw new Error(`01-hook: no ticket #${number}`)
    const moved: Ticket = { ...ticket, columnId: columnId(BOARD, to) }
    if (to === 'In Progress') {
      moved.assignee = AGENTS[number] ?? ticket.assignee
      moved.run = {
        startedAt: ago({ minutes: 1 }),
        seenAt: ago({}),
        stopRequested: null,
        step: STEPS[number] ?? 'Read: src/app/boot.ts',
        tokens: 6_240,
      }
    } else if (to === 'Review') {
      moved.run = null
      moved.pullRequest = pullRequest({
        repo: 'acme/lumen',
        number: 300 + number,
        title: ticket.title,
        checks: 'passing',
      })
    } else {
      moved.run = null
      moved.pullRequest = ticket.pullRequest && { ...ticket.pullRequest, state: 'merged' }
    }
    const rest = detail.tickets.filter((other) => other !== ticket)
    return withBoard(world, boardDetail({ ...detail, tickets: [moved, ...rest] }))
  }

/**
 * How the app opens: the plans lane folded to a strip, which makes room for the columns the hops go through (without
 * it Review runs off the 1280 px of the frame).
 */
export const APP_STORAGE = { [storageKeys.plansLaneFolded(BOARD)]: true }

/** What the board is scrolled to, so that Todo, In Progress and Review stand whole in the frame and Done is half in. */
export const SCROLL_TO = 'section[aria-label="In Progress"]'
