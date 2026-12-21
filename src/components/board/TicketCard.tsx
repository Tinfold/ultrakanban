import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import {
  BanIcon,
  CalendarIcon,
  CircleCheckIcon,
  CircleIcon,
  CoinsIcon,
  CornerLeftUpIcon,
  GitMergeConflictIcon,
  HandIcon,
  ListTreeIcon,
  MessageSquareIcon,
  PaperclipIcon,
  SquareCheckIcon,
  UnplugIcon,
} from 'lucide-react'
import { openBlockers } from '@shared/blockers'
import type { Ticket, TicketUsage } from '@shared/domain'
import { AutoMergeHint } from '@/components/common/AutoMergeHint'
import { CheckStatusIcon } from '@/components/common/CheckStatusIcon'
import { PriorityIcon } from '@/components/common/PriorityIcon'
import { PullRequestAnchor } from '@/components/common/PullRequestAnchor'
import { PullRequestIcon } from '@/components/common/PullRequestIcon'
import { EpicChip } from '@/components/common/EpicChip'
import { RepeatBadge } from '@/components/common/RepeatBadge'
import { TagChip } from '@/components/common/TagChip'
import { UserAvatar } from '@/components/common/UserAvatar'
import { WaitingBadge } from '@/components/common/WaitingBadge'
import { outsideAgent, outsideAgentNote } from '@/lib/board-view'
import { COST_NOTE, dueState, formatDueDate, formatModel, formatUsage, formatUsageShort, ticketRef } from '@/lib/format'
import { checklistProgress } from '@/lib/markdown'
import { CONFLICTS_HINT } from '@/lib/pull-request'
import { cn } from '@/lib/utils'
import { isRepeatingTag, ticketRepeatStatus } from '@/lib/workflow'
import { useBoardContext } from './board-context'
import { stopCardEvents } from './card-events'
import { QuickMergeButton } from './QuickMergeButton'
import { RunStatus } from './RunStatus'
import { useSelection } from './selection-context'

const DUE_STYLES = {
  overdue: 'text-red-600 dark:text-red-400',
  soon: 'text-amber-600 dark:text-amber-400',
  later: '',
}

/** The tooltip of a ticket's usage: its tokens, runs and cost, with what the cost is. */
const usageTitle = (usage: TicketUsage) =>
  usage.costUsd === null ? formatUsage(usage) : `${formatUsage(usage)}\n${COST_NOTE}`

interface TicketCardProps {
  ticket: Ticket
  overlay?: boolean
  /** Shows whether the ticket is selected, while tickets are being selected. */
  selecting?: boolean
  selected?: boolean
}

export function TicketCard({ ticket, overlay, selecting, selected }: TicketCardProps) {
  const { detail, tagsById, epicsById, ticketsById, columnsById } = useBoardContext()
  const checklist = checklistProgress(ticket.description)
  const repeatStatus = ticketRepeatStatus(detail, ticket)
  // Its repeat badge says what the `repeating` tag does.
  const tags = ticket.tagIds
    .flatMap((tagId) => tagsById.get(tagId) ?? [])
    .filter((tag) => !ticket.repeat || !isRepeatingTag(tag))
  // The agent doesn't claim a ticket that waits for an unfinished one, so say why it sits there.
  const blockers = openBlockers(ticket, detail.tickets, detail.board.doneColumnId ?? detail.columns.at(-1)?.id)
  const parent = ticket.parentId ? ticketsById.get(ticket.parentId) : undefined
  const epic = ticket.epicId ? epicsById.get(ticket.epicId) : undefined
  const subtickets = ticket.subtickets
  const outsider = outsideAgent(ticket, detail.board, columnsById.get(ticket.columnId))
  const hasMeta =
    outsider ||
    blockers.length > 0 ||
    subtickets ||
    ticket.repeat ||
    ticket.dueDate ||
    checklist.total > 0 ||
    ticket.commentCount > 0 ||
    ticket.attachmentCount > 0 ||
    ticket.usage.runs > 0 ||
    ticket.pullRequest ||
    ticket.noAutoMerge ||
    ticket.waitingSince ||
    ticket.estimate ||
    ticket.agentModel ||
    ticket.agentEffort ||
    ticket.approval === 'pending'
  const canMerge =
    !overlay &&
    !selecting &&
    ticket.columnId === detail.board.reviewColumnId &&
    (ticket.pullRequest?.state === 'open' || ticket.pullRequest?.state === 'unknown')

  return (
    <div
      className={cn(
        'rounded-lg border bg-card px-3 py-2.5 text-card-foreground shadow-xs transition-[border-color,box-shadow] hover:border-foreground/15',
        overlay && 'rotate-[1.5deg] cursor-grabbing border-foreground/20 shadow-xl',
        selected && 'border-primary/60 bg-primary/5 ring-1 ring-primary/60 hover:border-primary/60',
      )}
    >
      <div className="flex items-center gap-1.5">
        {selecting &&
          (selected ? (
            <CircleCheckIcon className="size-3.5 shrink-0 text-primary" aria-label="Selected" />
          ) : (
            <CircleIcon className="size-3.5 shrink-0 text-muted-foreground/60" aria-label="Not selected" />
          ))}
        <PriorityIcon priority={ticket.priority} className="size-3.5" />
        <span className="font-mono text-[11px] text-muted-foreground">{ticketRef(ticket.number)}</span>
        {parent && (
          <span
            className="flex items-center gap-0.5 font-mono text-[11px] text-muted-foreground/70"
            title={`Sub-ticket of ${ticketRef(parent.number)}: ${parent.title}`}
          >
            <CornerLeftUpIcon className="size-3" />
            {ticketRef(parent.number)}
          </span>
        )}
        {ticket.assignee && <UserAvatar name={ticket.assignee} size="xs" className="ml-auto" />}
      </div>
      <p className="mt-1.5 line-clamp-3 text-[13px] leading-snug font-medium text-pretty break-words">{ticket.title}</p>
      {(epic || tags.length > 0) && (
        <div className="mt-2 flex flex-wrap gap-1">
          {epic && <EpicChip epic={epic} />}
          {tags.map((tag) => (
            <TagChip key={tag.id} tag={tag} />
          ))}
        </div>
      )}
      {hasMeta && (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground [&_svg]:size-3">
          {outsider && (
            <span
              className="flex items-center gap-1 rounded-sm border border-violet-500/40 bg-violet-500/10 px-1 font-medium leading-4 text-violet-700 dark:text-violet-300"
              title={`Claimed by ${outsider}. ${outsideAgentNote(detail.board)}`}
            >
              <UnplugIcon />
              External agent
            </span>
          )}
          <WaitingBadge ticket={ticket} />
          {ticket.estimate && (
            <span
              className="rounded-sm border px-1 font-medium leading-4"
              title={`Its agent estimated it at size ${ticket.estimate} (S, M or L)`}
            >
              {ticket.estimate}
            </span>
          )}
          {(ticket.agentModel || ticket.agentEffort) && (
            <span className="font-mono" title="The model and effort its agent works it with">
              {[ticket.agentModel && formatModel(ticket.agentModel), ticket.agentEffort].filter(Boolean).join(' · ')}
            </span>
          )}
          {blockers.length > 0 && (
            <span
              className="flex items-center gap-1 text-amber-600 dark:text-amber-400"
              title="Waits for these tickets to be done; the agent won't take it until then"
            >
              <BanIcon />
              Blocked by {blockers.map(ticketRef).join(', ')}
            </span>
          )}
          {subtickets && (
            <span
              className={cn(
                'flex items-center gap-1 tabular-nums',
                subtickets.done === subtickets.total
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-amber-600 dark:text-amber-400',
              )}
              title={
                subtickets.done === subtickets.total
                  ? 'All its sub-tickets are done'
                  : "Sub-tickets done; the agent won't take it until they all are"
              }
            >
              <ListTreeIcon />
              {subtickets.done}/{subtickets.total}
            </span>
          )}
          {ticket.repeat && (
            <RepeatBadge
              schedule={ticket.repeat.schedule}
              end={ticket.repeat.end}
              ended={repeatStatus?.ended}
              nextRun={repeatStatus?.text}
            />
          )}
          {ticket.dueDate && (
            <span className={cn('flex items-center gap-1', DUE_STYLES[dueState(ticket.dueDate)])}>
              <CalendarIcon />
              {formatDueDate(ticket.dueDate)}
            </span>
          )}
          {checklist.total > 0 && (
            <span
              className={cn(
                'flex items-center gap-1 tabular-nums',
                checklist.done === checklist.total && 'text-emerald-600 dark:text-emerald-400',
              )}
            >
              <SquareCheckIcon />
              {checklist.done}/{checklist.total}
            </span>
          )}
          {ticket.pullRequest && (
            <span className="flex items-center gap-1 tabular-nums" title={ticket.pullRequest.title ?? undefined}>
              {/* Straight to the pull request: a click on it doesn't open the ticket, nor a press pick the card up. */}
              <PullRequestAnchor
                href={ticket.pullRequest.url}
                aria-label={`Open pull request #${ticket.pullRequest.number}`}
                className="flex items-center gap-1 hover:text-foreground hover:underline"
                {...stopCardEvents}
              >
                <PullRequestIcon state={ticket.pullRequest.state} />#{ticket.pullRequest.number}
              </PullRequestAnchor>
              {ticket.pullRequest.checks && (
                <CheckStatusIcon status={ticket.pullRequest.checks} failingChecks={ticket.pullRequest.failingChecks} />
              )}
            </span>
          )}
          {ticket.pullRequest?.conflicts && (
            <span className="flex items-center gap-1 text-amber-600 dark:text-amber-400" title={CONFLICTS_HINT}>
              <GitMergeConflictIcon />
              Conflicts
            </span>
          )}
          {ticket.noAutoMerge && (
            <span
              className="flex items-center"
              title="Don't merge automatically: the board's auto-merge leaves its pull request for a person to merge"
              aria-label="Don't merge automatically"
            >
              <HandIcon />
            </span>
          )}
          {ticket.attachmentCount > 0 && (
            <span className="flex items-center gap-1 tabular-nums">
              <PaperclipIcon />
              {ticket.attachmentCount}
            </span>
          )}
          {ticket.commentCount > 0 && (
            <span className="flex items-center gap-1 tabular-nums">
              <MessageSquareIcon />
              {ticket.commentCount}
            </span>
          )}
          {ticket.usage.runs > 0 && (
            <span className="flex items-center gap-1 tabular-nums" title={usageTitle(ticket.usage)}>
              <CoinsIcon />
              {formatUsageShort(ticket.usage)}
            </span>
          )}
          {/* With a run going it goes next to the run's Stop button instead. */}
          {canMerge && !ticket.run && <QuickMergeButton ticket={ticket} />}
        </div>
      )}
      {ticket.autoMergeWait && (
        <AutoMergeHint wait={ticket.autoMergeWait} className="mt-2 text-[11px] [&_svg]:size-3" />
      )}
      {ticket.run && (
        <RunStatus ticket={ticket} stepBelow>
          {canMerge && <QuickMergeButton ticket={ticket} />}
        </RunStatus>
      )}
    </div>
  )
}

interface SortableTicketCardProps {
  ticket: Ticket
  columnId: string
  onOpen: (ticketId: string) => void
}

export function SortableTicketCard({ ticket, columnId, onOpen }: SortableTicketCardProps) {
  const selection = useSelection()
  const selected = selection.isSelected(ticket.id)
  const { setNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({
    id: ticket.id,
    data: { type: 'ticket' },
  })

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        // A long press picks the ticket up on phones, so it must not select text or open the callout menu.
        'cursor-pointer rounded-lg outline-none select-none focus-visible:ring-2 focus-visible:ring-ring [-webkit-touch-callout:none]',
        isDragging && 'opacity-40',
      )}
      aria-label={`${ticketRef(ticket.number)} ${ticket.title}`}
      data-ticket-id={ticket.id}
      data-column-id={columnId}
      {...attributes}
      aria-pressed={selection.selecting ? selected : undefined}
      {...listeners}
      onClick={(event) => {
        // Ctrl/cmd-click and shift-click select tickets; once any is, a plain click (or tap) does too.
        if (event.shiftKey || event.metaKey || event.ctrlKey || selection.selecting) {
          event.preventDefault()
          selection.click(ticket.id, event.shiftKey)
        } else onOpen(ticket.id)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && selection.selecting) selection.click(ticket.id, event.shiftKey)
        else if (event.key === 'Enter') onOpen(ticket.id)
        else listeners?.onKeyDown?.(event)
      }}
    >
      <TicketCard ticket={ticket} selecting={selection.selecting} selected={selected} />
    </div>
  )
}
