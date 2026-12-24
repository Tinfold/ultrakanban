import { DndContext, DragOverlay, MeasuringStrategy } from '@dnd-kit/core'
import { horizontalListSortingStrategy, SortableContext } from '@dnd-kit/sortable'
import { Fragment, useRef } from 'react'
import { createPortal } from 'react-dom'
import { PlansLane } from '@/components/plan/PlansLane'
import { useCardKeyboardNav } from '@/hooks/use-card-keyboard-nav'
import { ARCHIVED_LANE, laneOrder } from '@/lib/board-view'
import { AddColumn } from './AddColumn'
import { ArchivedLane, ArchivedTicket } from './ArchivedLane'
import { useBoardContext } from './board-context'
import { BoardColumn } from './BoardColumn'
import { TicketCard } from './TicketCard'
import { useBoardDnd } from './use-board-dnd'

const measuring = { droppable: { strategy: MeasuringStrategy.Always } }

interface BoardCanvasProps {
  /** Visible ticket ids per column and in the archived lane, in display order. */
  grouping: Record<string, string[]>
  searching: boolean
  reorderable: boolean
  onOpenTicket: (ticketId: string) => void
  onNewPlan: () => void
}

export function BoardCanvas({ grouping, searching, reorderable, onOpenTicket, onNewPlan }: BoardCanvasProps) {
  const { detail, ticketsById, columnsById, dropTicket } = useBoardContext()
  const scrollerRef = useRef<HTMLDivElement>(null)
  const dnd = useBoardDnd(grouping, reorderable, scrollerRef)
  const activeTicket = dnd.active?.type === 'ticket' ? ticketsById.get(dnd.active.id) : undefined
  const activeColumn = dnd.active?.type === 'column' ? columnsById.get(dnd.active.id) : undefined
  const columnIds = detail.columns.map((column) => column.id)
  const laneIds = laneOrder(detail)
  const archivedIndex = laneIds.indexOf(ARCHIVED_LANE)
  const archivedIds = dnd.grouping[ARCHIVED_LANE]
  const onCardKeyDown = useCardKeyboardNav(laneIds, dnd.grouping, dropTicket)

  return (
    <DndContext measuring={measuring} {...dnd.dndContextProps}>
      <div
        ref={scrollerRef}
        onKeyDown={onCardKeyDown}
        className="flex h-full snap-x snap-mandatory items-start gap-3 overflow-x-auto overscroll-x-contain px-4 pt-3 pb-4 sm:snap-none"
      >
        <PlansLane boardId={detail.board.id} onNewPlan={onNewPlan} />
        <SortableContext items={columnIds} strategy={horizontalListSortingStrategy}>
          {detail.columns.map((column, index) => (
            <Fragment key={column.id}>
              <BoardColumn
                column={column}
                ticketIds={dnd.grouping[column.id] ?? []}
                dropTarget={!!activeTicket && dnd.grouping[column.id]?.includes(activeTicket.id)}
                reorderable={reorderable}
                onOpenTicket={onOpenTicket}
              />
              {index === archivedIndex - 1 && (
                <ArchivedLane
                  ticketIds={archivedIds}
                  // Unfolded while a search has matches in it, and to drop a ticket in it on phones, where it needs the
                  // screen to itself.
                  forceOpen={(searching && archivedIds.length > 0) || (!!activeTicket && dnd.paged)}
                  dropTarget={!!activeTicket && archivedIds.includes(activeTicket.id)}
                  // The columns after it would slide over it while one is dragged.
                  className={activeColumn && archivedIndex < laneIds.length - 1 ? 'invisible' : undefined}
                  onOpenTicket={onOpenTicket}
                />
              )}
            </Fragment>
          ))}
        </SortableContext>
        <AddColumn />
      </div>
      {createPortal(
        <DragOverlay dropAnimation={{ duration: 180, easing: 'cubic-bezier(0.2, 0, 0, 1)' }}>
          {activeTicket &&
            (activeTicket.archived ? (
              <ArchivedTicket ticket={activeTicket} overlay />
            ) : (
              <TicketCard ticket={activeTicket} overlay />
            ))}
          {activeColumn && (
            <div className="flex h-11 w-72 items-center rounded-xl border bg-muted px-3 text-[13px] font-semibold shadow-xl">
              {activeColumn.name}
            </div>
          )}
        </DragOverlay>,
        document.body,
      )}
    </DndContext>
  )
}
