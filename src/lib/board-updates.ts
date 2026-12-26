/** Pure BoardDetail transformations used for optimistic updates. The server stays the source of truth. */
import {
  type BoardDetail,
  type BoardSummary,
  type Column,
  type Epic,
  parsePullRequestUrl,
  type Repeat,
  type Tag,
  type Ticket,
} from '@shared/domain'
import { pendingDeletes } from './pending-deletes'
import { nextRunOf, type RepeatSetting } from './repeat'
import { isRepeatingTag } from './workflow'

export type BoardPatch = Partial<
  Pick<
    BoardSummary,
    | 'name'
    | 'description'
    | 'reviewColumnId'
    | 'doneColumnId'
    | 'githubRepo'
    | 'localRepoPath'
    | 'agentEnabled'
    | 'agentName'
    | 'agentModel'
    | 'agentEffort'
    | 'agentConcurrency'
    | 'agentMaxTurns'
    | 'agentMaxBuildGb'
    | 'agentConflictConcurrency'
    | 'agentConflictModel'
    | 'agentConflictEffort'
    | 'agentCiModel'
    | 'agentCiEffort'
    | 'agentBacklog'
    | 'agentAllSkills'
    | 'agentDocker'
    | 'autoMerge'
    | 'ignoreBillingFailures'
    | 'deleteMergedBranches'
    | 'archiveDoneDays'
    | 'autoArchive'
    | 'approvalSize'
    | 'notifyUrl'
  >
>
export type TicketPatch = Partial<
  Pick<
    Ticket,
    | 'title'
    | 'description'
    | 'priority'
    | 'assignee'
    | 'dueDate'
    | 'agentEffort'
    | 'agentModel'
    | 'agentDocker'
    | 'noAutoMerge'
    | 'agentUltracode'
    | 'tagIds'
    | 'epicId'
  >
> & {
  /** Set as a whole; `null` turns it off. */
  repeat?: RepeatSetting | null
}
export type ColumnPatch = Partial<Pick<Column, 'name' | 'color' | 'wipLimit'>>
export type TagPatch = Partial<Pick<Tag, 'name' | 'color'>>
export type EpicPatch = Partial<Pick<Epic, 'title' | 'description' | 'color'>>

/** Drops `undefined` values so a patch only changes the fields it sets, matching the API's semantics. */
const defined = <T extends object>(patch: T) =>
  Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) as Partial<T>

const byPosition = (a: { position: number }, b: { position: number }) => a.position - b.position

export const patchBoard = (detail: BoardDetail, patch: BoardPatch): BoardDetail => ({
  ...detail,
  board: { ...detail.board, ...defined(patch) },
})

type ListKey = 'tickets' | 'columns' | 'tags' | 'epics'

/** The board with `item` at the end of one of its lists, in place of the one of its id if there is one. */
const appendTo = <K extends ListKey>(detail: BoardDetail, key: K, item: BoardDetail[K][number]): BoardDetail => ({
  ...detail,
  [key]: [...(detail[key] as { id: string }[]).filter((existing) => existing.id !== item.id), item],
})

/** The board with the defined fields of `patch` set on the item of this id in one of its lists. */
const patchIn = (detail: BoardDetail, key: ListKey, id: string, patch: object): BoardDetail => ({
  ...detail,
  [key]: (detail[key] as { id: string }[]).map((item) => (item.id === id ? { ...item, ...defined(patch) } : item)),
})

/** When a ticket that enters or is in a column at `from` runs next: only the done column has a next run. */
const nextAtIn = (detail: BoardDetail, columnId: string, repeat: Omit<Repeat, 'nextAt'>, from: Date) =>
  columnId === detail.board.doneColumnId ? (nextRunOf(repeat, from)?.toISOString() ?? null) : null

/** What changes on a ticket when its repeat is set: the runs so far stay, and the `repeating` tag follows. */
function repeatChange(detail: BoardDetail, ticket: Ticket, setting: RepeatSetting | null) {
  const marker = detail.tags.find(isRepeatingTag)?.id
  if (!setting && !ticket.repeat) return { repeat: null }
  const tagIds = ticket.tagIds.filter((tagId) => tagId !== marker)
  if (!setting) return { repeat: null, tagIds }
  const current = ticket.repeat
  const rescheduled =
    current?.timeZone !== setting.timeZone || JSON.stringify(current.schedule) !== JSON.stringify(setting.schedule)
  // A new schedule counts from now, a new end alone from when it did before.
  const from = rescheduled ? new Date() : new Date(ticket.movedAt)
  const repeat = { ...setting, runs: current?.runs ?? 0 }
  return {
    repeat: { ...repeat, nextAt: nextAtIn(detail, ticket.columnId, repeat, from) },
    tagIds: marker ? [...tagIds, marker] : tagIds,
  }
}

export const patchTicket = (detail: BoardDetail, ticketId: string, { repeat, ...patch }: TicketPatch): BoardDetail => ({
  ...detail,
  tickets: detail.tickets.map((ticket) => {
    if (ticket.id !== ticketId) return ticket
    const patched = { ...ticket, ...defined(patch) }
    return repeat === undefined ? patched : { ...patched, ...repeatChange(detail, patched, repeat) }
  }),
})

export const addTicket = (detail: BoardDetail, ticket: Ticket) => appendTo(detail, 'tickets', ticket)

/** Marks the run working the ticket as asked to stop by `by`, unless someone already asked; nothing without a run. */
export const requestStop = (detail: BoardDetail, ticketId: string, by: string): BoardDetail => ({
  ...detail,
  tickets: detail.tickets.map((ticket) =>
    ticket.id === ticketId && ticket.run && !ticket.run.stopRequested
      ? { ...ticket, run: { ...ticket.run, stopRequested: { at: new Date().toISOString(), by } } }
      : ticket,
  ),
})

/** Links a pull request whose state is not known until the server has checked GitHub. */
export function linkPullRequest(detail: BoardDetail, ticketId: string, url: string | null): BoardDetail {
  const parsed = url === null ? null : parsePullRequestUrl(url)
  return {
    ...detail,
    tickets: detail.tickets.map((ticket) =>
      ticket.id === ticketId
        ? {
            ...ticket,
            pullRequest: parsed && {
              url: parsed.url,
              repo: parsed.repo,
              number: parsed.number,
              state: 'unknown',
              title: null,
              conflicts: false,
              checks: null,
              failingChecks: [],
              checkedAt: null,
            },
          }
        : ticket,
    ),
  }
}

export const removeTicket = (detail: BoardDetail, ticketId: string): BoardDetail => ({
  ...detail,
  tickets: detail.tickets.filter((ticket) => ticket.id !== ticketId),
})

export function withoutPendingDeletes(detail: BoardDetail): BoardDetail {
  const tickets = detail.tickets.filter((ticket) => !pendingDeletes.has(ticket.id))
  return tickets.length === detail.tickets.length ? detail : { ...detail, tickets }
}

/** Where a ticket is: its column and its index there, which `moveTicket` takes to put it back. */
export function placementOf(detail: BoardDetail, ticketId: string) {
  const ticket = detail.tickets.find((candidate) => candidate.id === ticketId)
  if (!ticket) return undefined
  const position = detail.tickets
    .filter((other) => other.columnId === ticket.columnId)
    .sort(byPosition)
    .findIndex((other) => other.id === ticketId)
  return { columnId: ticket.columnId, position }
}

export function moveTicket(detail: BoardDetail, ticketId: string, columnId: string, position?: number): BoardDetail {
  const ids = detail.tickets
    .filter((ticket) => ticket.columnId === columnId && ticket.id !== ticketId)
    .sort(byPosition)
    .map((ticket) => ticket.id)
  ids.splice(position ?? ids.length, 0, ticketId)
  const positions = new Map(ids.map((id, index) => [id, index]))
  return {
    ...detail,
    tickets: detail.tickets.map((ticket) => {
      if (!positions.has(ticket.id)) return ticket
      // Entering another column restarts the time towards archiving.
      const moved = ticket.id === ticketId && ticket.columnId !== columnId
      const repeat = ticket.repeat && {
        ...ticket.repeat,
        nextAt: moved ? nextAtIn(detail, columnId, ticket.repeat, new Date()) : ticket.repeat.nextAt,
      }
      return { ...ticket, columnId, position: positions.get(ticket.id)!, repeat, ...(moved && { archived: false }) }
    }),
  }
}

/** Archives or unarchives tickets, which stay in their column (see `Ticket.archived`). */
export function setArchived(detail: BoardDetail, ticketIds: string[], archived: boolean): BoardDetail {
  const ids = new Set(ticketIds)
  return {
    ...detail,
    tickets: detail.tickets.map((ticket) => (ids.has(ticket.id) ? { ...ticket, archived } : ticket)),
  }
}

export interface BulkChange {
  moveTo?: string
  priority?: Ticket['priority']
  addTagIds?: string[]
  removeTagIds?: string[]
  /** The epic to put them in; null takes them out of theirs. */
  epicId?: string | null
  /** The model and effort to work them with; null follows the board's setting. */
  agentModel?: string | null
  agentEffort?: Ticket['agentEffort']
}

/** Applies the same change to several tickets; moved tickets are appended in the order given, like the API does. */
export function bulkChangeTickets(detail: BoardDetail, ticketIds: string[], change: BulkChange): BoardDetail {
  const ids = new Set(ticketIds)
  let next: BoardDetail = {
    ...detail,
    tickets: detail.tickets.map((ticket) => {
      if (!ids.has(ticket.id)) return ticket
      const tagIds = [...new Set([...ticket.tagIds, ...(change.addTagIds ?? [])])].filter(
        (tagId) => !change.removeTagIds?.includes(tagId),
      )
      const epicId = change.epicId === undefined ? ticket.epicId : change.epicId
      return {
        ...ticket,
        tagIds,
        epicId,
        priority: change.priority ?? ticket.priority,
        agentModel: change.agentModel === undefined ? ticket.agentModel : change.agentModel,
        agentEffort: change.agentEffort === undefined ? ticket.agentEffort : change.agentEffort,
      }
    }),
  }
  if (change.moveTo) {
    for (const ticketId of ticketIds) {
      const ticket = next.tickets.find(({ id }) => id === ticketId)
      if (ticket && ticket.columnId !== change.moveTo) next = moveTicket(next, ticketId, change.moveTo)
    }
  }
  return next
}

export const addColumn = (detail: BoardDetail, column: Column) => appendTo(detail, 'columns', column)

export const patchColumn = (detail: BoardDetail, columnId: string, patch: ColumnPatch) =>
  patchIn(detail, 'columns', columnId, patch)

export function moveColumn(detail: BoardDetail, columnId: string, position: number): BoardDetail {
  const columns = detail.columns.filter((column) => column.id !== columnId)
  columns.splice(
    position,
    0,
    detail.columns.find((column) => column.id === columnId)!,
  )
  return { ...detail, columns: columns.map((column, index) => ({ ...column, position: index })) }
}

/** Archives the column's tickets (see `Ticket.archived`). */
export const archiveColumn = (detail: BoardDetail, columnId: string): BoardDetail => ({
  ...detail,
  tickets: detail.tickets.map((ticket) => (ticket.columnId === columnId ? { ...ticket, archived: true } : ticket)),
})

export function removeColumn(detail: BoardDetail, columnId: string, moveTicketsTo?: string): BoardDetail {
  const offset = detail.tickets.length
  return {
    ...detail,
    columns: detail.columns.filter((column) => column.id !== columnId),
    tickets: moveTicketsTo
      ? detail.tickets.map((ticket) =>
          ticket.columnId === columnId
            ? { ...ticket, columnId: moveTicketsTo, position: offset + ticket.position }
            : ticket,
        )
      : detail.tickets.filter((ticket) => ticket.columnId !== columnId),
  }
}

export const addTag = (detail: BoardDetail, tag: Tag) => appendTo(detail, 'tags', tag)

export const patchTag = (detail: BoardDetail, tagId: string, patch: TagPatch) => patchIn(detail, 'tags', tagId, patch)

export const removeTag = (detail: BoardDetail, tagId: string): BoardDetail => ({
  ...detail,
  tags: detail.tags.filter((tag) => tag.id !== tagId),
  tickets: detail.tickets.map((ticket) =>
    ticket.tagIds.includes(tagId) ? { ...ticket, tagIds: ticket.tagIds.filter((id) => id !== tagId) } : ticket,
  ),
})

export const addEpic = (detail: BoardDetail, epic: Epic): BoardDetail => ({
  ...detail,
  epics: detail.epics.some((existing) => existing.id === epic.id)
    ? detail.epics.map((existing) => (existing.id === epic.id ? epic : existing))
    : [...detail.epics, epic],
})

export const patchEpic = (detail: BoardDetail, epicId: string, patch: EpicPatch) =>
  patchIn(detail, 'epics', epicId, patch)

export const removeEpic = (detail: BoardDetail, epicId: string): BoardDetail => ({
  ...detail,
  epics: detail.epics.filter((epic) => epic.id !== epicId),
  tickets: detail.tickets.map((ticket) => (ticket.epicId === epicId ? { ...ticket, epicId: null } : ticket)),
})
