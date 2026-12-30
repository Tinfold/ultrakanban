import { ClipboardCheckIcon, GaugeIcon, MessageCircleQuestionIcon } from 'lucide-react'
import { Link } from 'wouter'
import type { Ticket } from '@shared/domain'
import { GUARDRAILS_URL, limitLabel } from '@shared/guardrails'
import { formatDateTime } from '@/lib/format'
import { cn } from '@/lib/utils'

/**
 * Shown while a ticket's agent waits for a person: approval of its plan, an answer to its latest comment, or any comment
 * after its runs were stopped at a hardware limit (a link to the limits).
 */
export function WaitingBadge({ ticket, className }: { ticket: Ticket; className?: string }) {
  if (ticket.approval === 'pending') {
    return (
      <span
        className={cn('flex shrink-0 items-center gap-1 text-violet-600 dark:text-violet-400', className)}
        title={`${ticket.assignee ?? 'The agent'} estimated it at size ${ticket.estimate} and waits for someone to approve its plan before working it`}
      >
        <ClipboardCheckIcon />
        Awaiting approval
      </span>
    )
  }
  if (!ticket.waitingSince) return null
  if (ticket.limitStop) {
    return (
      <Link
        href={GUARDRAILS_URL}
        draggable={false}
        // On a card, which opens the ticket on a click or Enter.
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
        className={cn('flex shrink-0 items-center gap-1 text-amber-600 hover:underline dark:text-amber-400', className)}
        title={`Its runs hit a hardware limit ${ticket.limitStop.hits} times, last stopped at the ${limitLabel(ticket.limitStop)}. Any comment restarts it; click for the limits`}
      >
        <GaugeIcon />
        Stopped at a limit
      </Link>
    )
  }
  return (
    <span
      className={cn('flex shrink-0 items-center gap-1 text-sky-600 dark:text-sky-400', className)}
      title={`${ticket.assignee} commented on ${formatDateTime(ticket.waitingSince)} and is waiting for an answer`}
    >
      <MessageCircleQuestionIcon />
      Waiting on you
    </span>
  )
}
