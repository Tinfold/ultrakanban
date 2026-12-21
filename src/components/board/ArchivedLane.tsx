import { useDraggable, useDroppable } from '@dnd-kit/core'
import { ArchiveIcon, CircleCheckIcon, CircleIcon, PanelLeftCloseIcon } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import type { Tag, Ticket } from '@shared/domain'
import { EpicChip } from '@/components/common/EpicChip'
import { ColorDot, TagChip } from '@/components/common/TagChip'
import { Button } from '@/components/ui/button'
import { useStoredState } from '@/hooks/use-stored-state'
import { ARCHIVED_LANE, fittingCount } from '@/lib/board-view'
import { ticketRef } from '@/lib/format'
import { storageKeys } from '@/lib/storage'
import { cn } from '@/lib/utils'
import { useBoardContext } from './board-context'
import { useTicketPress } from './use-ticket-press'

/** How many tickets the lane lists at first, and how many more each "Show more" adds. */
const PAGE = 100

interface ArchivedLaneProps {
  ticketIds: string[]
  /** Shows it unfolded even if it is folded. */
  forceOpen: boolean
  /** Whether the ticket being dragged would be archived. */
  dropTarget: boolean
  className?: string
  onOpenTicket: (ticketId: string) => void
}

/**
 * The board's archived tickets, two short rows each, next to the done column. It isn't a column: the tickets stay in
 * theirs, and dropping one here archives it. It folds to a narrow strip.
 */
export function ArchivedLane({ ticketIds, forceOpen, dropTarget, className, onOpenTicket }: ArchivedLaneProps) {
  const { detail, ticketsById } = useBoardContext()
  const [folded, setFolded] = useStoredState(storageKeys.archivedLaneFolded(detail.board.id), false)
  const [limit, setLimit] = useState(PAGE)
  const { setNodeRef } = useDroppable({ id: ARCHIVED_LANE, data: { type: 'lane' } })
  const total = detail.tickets.filter((ticket) => ticket.archived).length

  if (folded && !forceOpen) {
    return (
      <button
        ref={setNodeRef}
        type="button"
        data-lane-id={ARCHIVED_LANE}
        onClick={() => setFolded(false)}
        title="Show archived tickets"
        className={cn(
          'flex max-h-full w-9 shrink-0 flex-col items-center gap-2 rounded-xl border border-dashed bg-muted/30 py-3 text-muted-foreground transition-shadow hover:bg-muted/60 hover:text-foreground',
          dropTarget && 'ring-2 ring-primary/25',
          className,
        )}
      >
        <ArchiveIcon className="size-4" />
        <span className="text-xs font-semibold [writing-mode:vertical-rl]">Archived</span>
        <span className="text-[10px] tabular-nums">{total}</span>
      </button>
    )
  }

  return (
    <section
      ref={setNodeRef}
      aria-label="Archived"
      data-lane-id={ARCHIVED_LANE}
      className={cn(
        'flex max-h-full w-[calc(100vw-3rem)] shrink-0 snap-center flex-col rounded-xl border border-dashed bg-muted/30 transition-shadow sm:w-72',
        dropTarget && 'ring-2 ring-primary/25',
        className,
      )}
    >
      <header className="flex h-11 shrink-0 items-center gap-2 pr-1.5 pl-3">
        <ArchiveIcon className="size-4 text-muted-foreground" />
        <h2 className="text-[13px] font-semibold">Archived</h2>
        <span className="text-xs text-muted-foreground tabular-nums">{total}</span>
        {!forceOpen && (
          <Button
            variant="ghost"
            size="icon-xs"
            className="ml-auto"
            aria-label="Fold archived tickets"
            title="Fold archived tickets"
            onClick={() => setFolded(true)}
          >
            <PanelLeftCloseIcon />
          </Button>
        )}
      </header>
      <div className="flex min-h-12 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain px-2 pb-2">
        {ticketIds.slice(0, limit).map((ticketId) => {
          const ticket = ticketsById.get(ticketId)
          return ticket && <DraggableArchivedTicket key={ticketId} ticket={ticket} onOpen={onOpenTicket} />
        })}
        {ticketIds.length > limit && (
          <Button
            variant="ghost"
            size="sm"
            className="shrink-0 text-muted-foreground"
            onClick={() => setLimit(limit + PAGE)}
          >
            Show more ({ticketIds.length - limit} left)
          </Button>
        )}
        {ticketIds.length === 0 && (
          <p className="rounded-lg border border-dashed px-3 py-4 text-center text-xs text-muted-foreground">
            {total > 0 ? 'No archived tickets match.' : 'Drop a ticket here to archive it.'}
          </p>
        )}
      </div>
    </section>
  )
}

function DraggableArchivedTicket({ ticket, onOpen }: { ticket: Ticket; onOpen: (ticketId: string) => void }) {
  const { selecting, selected, onClick, onKeyDown } = useTicketPress(ticket.id, onOpen)
  const { setNodeRef, attributes, listeners, isDragging } = useDraggable({ id: ticket.id, data: { type: 'ticket' } })

  return (
    <div
      ref={setNodeRef}
      className={cn(
        // A long press picks the ticket up on phones, so it must not select text or open the callout menu.
        'shrink-0 cursor-pointer rounded-md outline-none select-none focus-visible:ring-2 focus-visible:ring-ring [-webkit-touch-callout:none]',
        isDragging && 'opacity-40',
      )}
      aria-label={`${ticketRef(ticket.number)} ${ticket.title}`}
      data-ticket-id={ticket.id}
      data-column-id={ARCHIVED_LANE}
      {...attributes}
      aria-pressed={selecting ? selected : undefined}
      {...listeners}
      onClick={onClick}
      onKeyDown={(event) => {
        if (!onKeyDown(event)) listeners?.onKeyDown?.(event)
      }}
    >
      <ArchivedTicket ticket={ticket} selecting={selecting} selected={selected} />
    </div>
  )
}

interface ArchivedTicketProps {
  ticket: Ticket
  overlay?: boolean
  selecting?: boolean
  selected?: boolean
}

/** A ticket in at most two rows: its number and title, then its column (unless that is the done one), epic and tags. */
export function ArchivedTicket({ ticket, overlay, selecting, selected }: ArchivedTicketProps) {
  const { detail, tagsById, epicsById, columnsById } = useBoardContext()
  const column = ticket.columnId === detail.board.doneColumnId ? undefined : columnsById.get(ticket.columnId)
  const epic = ticket.epicId ? epicsById.get(ticket.epicId) : undefined
  const tags = ticket.tagIds.flatMap((tagId) => tagsById.get(tagId) ?? [])

  return (
    <div
      className={cn(
        'rounded-md border bg-card px-2 py-[3px] text-card-foreground transition-colors hover:border-foreground/15',
        overlay && 'cursor-grabbing border-foreground/20 shadow-xl',
        selected && 'border-primary/60 bg-primary/5 ring-1 ring-primary/60 hover:border-primary/60',
      )}
    >
      <div className="flex h-5 items-center gap-1.5">
        {selecting &&
          (selected ? (
            <CircleCheckIcon className="size-3.5 shrink-0 text-primary" aria-label="Selected" />
          ) : (
            <CircleIcon className="size-3.5 shrink-0 text-muted-foreground/60" aria-label="Not selected" />
          ))}
        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{ticketRef(ticket.number)}</span>
        <span className="truncate text-xs" title={ticket.title}>
          {ticket.title}
        </span>
      </div>
      {(column || epic || tags.length > 0) && (
        <div className="mt-0.5 flex h-4 items-center gap-1">
          {column && (
            <span
              className="flex max-w-2/5 shrink-0 items-center gap-1 pr-0.5 text-[10px] text-muted-foreground"
              title={`In ${column.name}`}
            >
              <ColorDot color={column.color} className="size-1.5" />
              <span className="truncate">{column.name}</span>
            </span>
          )}
          {epic && <EpicChip epic={epic} className="h-4 max-w-1/2 px-1 text-[10px] [&_svg]:size-2.5" />}
          {/* Measured again when any of them changes. */}
          {tags.length > 0 && <FittingTags key={tags.map((tag) => tag.name).join('\n')} tags={tags} />}
        </div>
      )}
    </div>
  )
}

/** Tag gap and the room "+N" takes, in px. */
const TAG_GAP = 4
const MORE_WIDTH = 20

/** The tags that fit in the rest of the row, then "+N" for the others. */
function FittingTags({ tags }: { tags: Tag[] }) {
  const ref = useRef<HTMLDivElement>(null)
  const [fit, setFit] = useState(tags.length)

  useLayoutEffect(() => {
    const row = ref.current
    if (!row) return
    // Every tag is rendered at first; the widths are kept for when the row changes size, as some are gone by then.
    const widths = [...row.children].map((chip) => chip.getBoundingClientRect().width)
    const measure = () => setFit(fittingCount(widths, row.clientWidth, TAG_GAP, MORE_WIDTH))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(row)
    return () => observer.disconnect()
  }, [])

  const rest = tags.slice(fit)
  return (
    <div ref={ref} className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
      {tags.slice(0, fit).map((tag) => (
        <TagChip key={tag.id} tag={tag} className="h-4 max-w-24 shrink-0 gap-1 px-1.5 text-[10px]" />
      ))}
      {rest.length > 0 && (
        <span
          className="shrink-0 text-[10px] text-muted-foreground tabular-nums"
          title={rest.map((tag) => tag.name).join(', ')}
        >
          +{rest.length}
        </span>
      )}
    </div>
  )
}
