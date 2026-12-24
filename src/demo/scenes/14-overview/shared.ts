import type { Overview, OverviewRange } from '@shared/domain'
import { ago } from '../../mock/builders'
import { withBoard, type DemoWorld } from '../../mock/world'
import { space } from '../../stage/tokens'
import { API_BOARD, BOARD, NUMBERS, TICKETS } from '../../story/ids'
import { MOMENTS, storyWorldAt } from '../../story/world'

/*
 * What both cuts of the scene share: the opening world and the targets. The scene opens on the story's `working`
 * moment, three agents at work: #70 waits for its plan to be approved and #66's checks fail. The overview's
 * needs-attention list wants a question as well (an agent that has asked and waits for the answer), so codex's #119 on
 * the API board asks one, 38 minutes ago: it is the oldest, so it leads the list.
 */

/** The three entries of the needs-attention list, top to bottom, with what each is waiting for. */
export const ATTENTION = [
  { key: 'question', id: `${API_BOARD}-119`, board: API_BOARD, number: 119 },
  { key: 'plan', id: TICKETS.syncEngine, board: BOARD, number: NUMBERS.syncEngine },
  { key: 'checks', id: TICKETS.appShell, board: BOARD, number: NUMBERS.appShell },
] as const

/** How long ago the question was asked. */
const ASKED = { minutes: 38 }

/** The story at `working`, with codex waiting for an answer on #119: on its board's card and in the overview. */
export function openingWorld(): DemoWorld {
  const world = storyWorldAt(MOMENTS.working)
  const [question] = ATTENTION
  const asked = ago(ASKED)

  const detail = world.boardDetails![question.board]
  if (!detail.tickets.some(({ id }) => id === question.id)) throw new Error(`14-overview: no ticket ${question.id}`)
  const tickets = detail.tickets.map((ticket) =>
    ticket.id === question.id ? { ...ticket, waitingSince: asked } : ticket,
  )

  const overviews = Object.fromEntries(
    Object.entries(world.overviews!).map(([range, overview]) => [range, withQuestion(overview, question.id, asked)]),
  ) as Record<OverviewRange, Overview>
  return { ...withBoard(world, { ...detail, tickets }), overviews }
}

function withQuestion(overview: Overview, id: string, since: string): Overview {
  return {
    ...overview,
    agents: overview.agents.map((agent) => ({
      ...agent,
      tickets: agent.tickets.map((ticket) => (ticket.id === id ? { ...ticket, waitingSince: since } : ticket)),
    })),
  }
}

/** The app's overview page, and the ids its tabs and sections carry. */
export const ROUTE = '/overview'

export const targets = {
  /** A tab of the side nav, by its id (`agents`, `activity`). */
  tab: (id: string) => `#overview-tab-${id}`,
  /** The "Needs attention" section: its title and its list. */
  attention: '#overview-needs-attention',
  /** An entry of the needs-attention list, the whole row. */
  entry: (id: string) => `#overview-needs-attention li:has(a[href$="ticket=${id}"])`,
  /** The agents' cards, the first section of their tab; the boards' table is the last. */
  agents: '#overview-panel-agents section',
  boards: '#overview-panel-agents section:last-child',
  /** The activity feed's list. */
  feed: '#overview-panel-activity section',
} as const

/** How wide an entry's avatar and text are in the list, in the app's px: the time at the far end of the row is left out. */
export const ENTRY_WIDTH = 356

/**
 * The shots' rectangles of the frame, in the app's px, for the pages that aren't drawn when their move starts (a tab's
 * content comes after its click). Measured on the desktop frame, 1280×720: the tabs at the left, the page from x = 240.
 */
export const SHOTS = {
  /** The list is ENTRY_WIDTH and a margin wide: its title and avatars are at the left. */
  listWidth: 468,
  /** The tabs and the page beside them, to click in. */
  page: { x: 0, y: 100, width: 1280, height: 520 },
  /** The first two agents' cards. */
  agents: { x: 232, y: 148, width: 1048, height: 344 },
  /** The tabs and the left of the page: the charts, and the feed under them. */
  activity: { x: 0, y: 124, width: 1064, height: 440 },
  /** The boards' table and its title, with the page scrolled to its end. */
  boards: { x: 232, y: 500, width: 1048, height: 208 },
} as const

/** The stage px at the bottom of the safe area that the camera leaves to the captions and the scene's scrim. */
export const CAMERA_ROOM = { long: space(31), short: space(36) } as const
