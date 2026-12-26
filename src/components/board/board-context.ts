import { createContext, useContext } from 'react'
import type { BoardDetail, Column, Epic, Tag, Ticket } from '@shared/domain'
import type { BoardActions } from '@/hooks/use-board-actions'

export interface BoardContextValue {
  detail: BoardDetail
  actions: BoardActions
  /** Moves a ticket, asking for confirmation when it would bypass the merged pull request requirement. */
  moveTicket: (ticketId: string, columnId: string, position?: number) => void
  /**
   * Drops a ticket on a column, or on `ARCHIVED_LANE` to archive it. An archived ticket dropped on its own column is
   * unarchived. `position` is the ticket's new place in the column, if that changes.
   */
  dropTicket: (ticketId: string, target: string, position?: number) => void
  ticketsById: Map<string, Ticket>
  columnsById: Map<string, Column>
  tagsById: Map<string, Tag>
  epicsById: Map<string, Epic>
  /** Everyone currently assigned to a ticket on this board. */
  assignees: string[]
}

export const BoardContext = createContext<BoardContextValue | null>(null)

export function useBoardContext() {
  const value = useContext(BoardContext)
  if (!value) throw new Error('useBoardContext must be used inside <BoardProvider>')
  return value
}
