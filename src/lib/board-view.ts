import {
  AGENT_DEFAULTS,
  type AgentEffort,
  type BoardDetail,
  type BoardSummary,
  type Column,
  IN_PROGRESS_COLUMN,
  isBoardAgent,
  type Priority,
  type Tag,
  type Ticket,
  type TicketSize,
} from '@shared/domain'
import { priorityRank } from './priority'

export const SORT_OPTIONS = {
  manual: 'Manual',
  priority: 'Priority',
  dueDate: 'Due date',
  updatedAt: 'Recently updated',
  createdAt: 'Newest',
  title: 'Title',
  cost: 'Cost',
} as const

export type SortKey = keyof typeof SORT_OPTIONS

export interface TicketFilter {
  priorities: Priority[]
  tagIds: string[]
  /** `null` matches unassigned tickets. */
  assignees: (string | null)[]
  /** `null` matches tickets in no epic. Missing from view preferences saved before there were epics. */
  epicIds?: (string | null)[]
  /** Models tickets are set to; `null` matches tickets using the board's. Missing from older saved preferences. */
  models?: (string | null)[]
  /** Effort levels tickets are set to; `null` matches tickets using the board's. Missing from older saved preferences. */
  efforts?: (AgentEffort | null)[]
  /** Size estimates; `null` matches tickets without one. Missing from older saved preferences. */
  estimates?: (TicketSize | null)[]
  /** Only tickets that repeat. Missing from older saved preferences. */
  repeating?: boolean
}

export interface ViewPrefs {
  sort: SortKey
  filter: TicketFilter
}

/**
 * The group of archived tickets, shown as a lane next to the done column. It is no column of the board: never send this
 * key to the server (its tickets keep their own `columnId`).
 */
export const ARCHIVED_LANE = 'lane:archived'

export const DEFAULT_VIEW: ViewPrefs = {
  sort: 'manual',
  filter: { priorities: [], tagIds: [], assignees: [], epicIds: [] },
}

export const NO_FILTER: TicketFilter = DEFAULT_VIEW.filter

export const activeFilterCount = (filter: TicketFilter) =>
  filter.priorities.length +
  filter.tagIds.length +
  filter.assignees.length +
  (filter.epicIds?.length ?? 0) +
  (filter.models?.length ?? 0) +
  (filter.efforts?.length ?? 0) +
  (filter.estimates?.length ?? 0) +
  (filter.repeating ? 1 : 0)

function matchesQuery(ticket: Ticket, query: string, tagsById: Map<string, Tag>) {
  const needle = query
    .trim()
    .toLowerCase()
    .replace(/^#(?=\d+$)/, '')
  if (!needle) return true
  return (
    String(ticket.number) === needle ||
    ticket.title.toLowerCase().includes(needle) ||
    ticket.description.toLowerCase().includes(needle) ||
    !!ticket.assignee?.toLowerCase().includes(needle) ||
    ticket.tagIds.some((tagId) => tagsById.get(tagId)?.name.toLowerCase().includes(needle))
  )
}

export function filterTickets(tickets: Ticket[], filter: TicketFilter, query: string, tagsById: Map<string, Tag>) {
  return tickets.filter(
    (ticket) =>
      (!filter.priorities.length || filter.priorities.includes(ticket.priority)) &&
      (!filter.tagIds.length || filter.tagIds.some((tagId) => ticket.tagIds.includes(tagId))) &&
      (!filter.assignees.length || filter.assignees.includes(ticket.assignee)) &&
      (!filter.epicIds?.length || filter.epicIds.includes(ticket.epicId)) &&
      (!filter.models?.length || filter.models.includes(ticket.agentModel)) &&
      (!filter.efforts?.length || filter.efforts.includes(ticket.agentEffort)) &&
      (!filter.estimates?.length || filter.estimates.includes(ticket.estimate)) &&
      (!filter.repeating || ticket.repeat !== null) &&
      matchesQuery(ticket, query, tagsById),
  )
}

const compareDue = (a: Ticket, b: Ticket) =>
  a.dueDate === b.dueDate ? 0 : !a.dueDate ? 1 : !b.dueDate ? -1 : a.dueDate.localeCompare(b.dueDate)

const COMPARATORS: Record<SortKey, (a: Ticket, b: Ticket) => number> = {
  manual: (a, b) => a.position - b.position,
  priority: (a, b) => priorityRank(b.priority) - priorityRank(a.priority) || a.position - b.position,
  dueDate: (a, b) => compareDue(a, b) || a.position - b.position,
  updatedAt: (a, b) => b.updatedAt.localeCompare(a.updatedAt),
  createdAt: (a, b) => b.createdAt.localeCompare(a.createdAt),
  cost: (a, b) => (b.usage.costUsd ?? -1) - (a.usage.costUsd ?? -1) || a.position - b.position,
  title: (a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' }),
}

/** Ticket ids per column id, in display order; the archived ones are in `ARCHIVED_LANE` instead, newest number first. */
export function groupTickets(board: BoardDetail, tickets: Ticket[], sort: SortKey): Record<string, string[]> {
  const groups: Record<string, Ticket[]> = Object.fromEntries(board.columns.map((column) => [column.id, []]))
  const archived: Ticket[] = []
  for (const ticket of tickets) (ticket.archived ? archived : groups[ticket.columnId])?.push(ticket)
  const grouping = Object.fromEntries(
    Object.entries(groups).map(([columnId, group]) => [columnId, group.sort(COMPARATORS[sort]).map((t) => t.id)]),
  )
  grouping[ARCHIVED_LANE] = archived.sort((a, b) => b.number - a.number).map((ticket) => ticket.id)
  return grouping
}

/**
 * The board's columns and the archived lane, left to right: the lane comes after the done column, or on a board without
 * one after the last column, once it has archived tickets.
 */
export function laneOrder({ board, columns, tickets }: Pick<BoardDetail, 'board' | 'columns' | 'tickets'>): string[] {
  const ids = columns.map((column) => column.id)
  const done = board.doneColumnId === null ? -1 : ids.indexOf(board.doneColumnId)
  if (done !== -1) ids.splice(done + 1, 0, ARCHIVED_LANE)
  else if (ids.length && tickets.some((ticket) => ticket.archived)) ids.push(ARCHIVED_LANE)
  return ids
}

/**
 * What dropping a ticket on a column or the archived lane does. Null leaves it as it is, other than its position in the
 * column.
 */
export function dropEffect(
  ticket: Pick<Ticket, 'columnId' | 'archived'>,
  target: string,
): 'archive' | 'unarchive' | 'move' | null {
  if (target === ARCHIVED_LANE) return ticket.archived ? null : 'archive'
  if (target !== ticket.columnId) return 'move'
  return ticket.archived ? 'unarchive' : null
}

/** How many items of these widths fit in a row, leaving room for a "+N" of `moreWidth` when not all of them do. */
export function fittingCount(widths: number[], available: number, gap: number, moreWidth: number) {
  let used = 0
  let withMore = 0
  for (const [index, width] of widths.entries()) {
    used += width + (index ? gap : 0)
    if (used > available) return withMore
    if (used + gap + moreWidth <= available) withMore = index + 1
  }
  return widths.length
}

const distinctSorted = (tickets: Ticket[], field: 'assignee' | 'agentModel') =>
  [...new Set(tickets.flatMap((ticket) => ticket[field] || []))].sort((a, b) => a.localeCompare(b))

export const assigneesOf = (tickets: Ticket[]) => distinctSorted(tickets, 'assignee')

export const modelsOf = (tickets: Ticket[]) => distinctSorted(tickets, 'agentModel')

/**
 * Who holds a ticket in progress other than the board's agent, e.g. another agent or a person working it through the
 * API: the agent loop neither runs it nor answers feedback on it. Null when the board's agent holds it, no one does, it
 * isn't in the In progress column, or the board has no agent switched on (then no ticket is the loop's).
 */
export function outsideAgent(
  ticket: Pick<Ticket, 'assignee'>,
  board: Pick<BoardSummary, 'agentEnabled' | 'agentName'>,
  column: Pick<Column, 'name'> | undefined,
) {
  if (!board.agentEnabled || !ticket.assignee || column?.name.toLowerCase() !== IN_PROGRESS_COLUMN) return null
  return isBoardAgent(board, ticket.assignee) ? null : ticket.assignee
}

/** What it means that someone other than the board's agent holds a ticket in progress (see `outsideAgent`). */
export const outsideAgentNote = (board: Pick<BoardSummary, 'agentName'>) =>
  `Not the board's agent (${board.agentName ?? AGENT_DEFAULTS.name}): it works this outside the agent loop, e.g. ` +
  "through the API. The loop doesn't run it or answer feedback on it."
