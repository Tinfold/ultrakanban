import { RepeatIcon, RotateCwIcon } from 'lucide-react'
import { useState } from 'react'
import type { Ticket } from '@shared/domain'
import { Button } from '@/components/ui/button'
import { useNow } from '@/hooks/use-now'
import { formatSchedule } from '@/lib/repeat'
import { cn } from '@/lib/utils'
import { ticketRepeatStatus } from '@/lib/workflow'
import { useBoardContext } from '../board/board-context'
import { RepeatPicker } from './RepeatPicker'

/** A ticket's repeat setting, when it runs next, and a button to run it now while it is done. */
export function RepeatField({ ticket, triggerClass }: { ticket: Ticket; triggerClass: string }) {
  const { detail, actions } = useBoardContext()
  const now = useNow()
  const [sending, setSending] = useState(false)
  const { repeat } = ticket
  const status = ticketRepeatStatus(detail, ticket, new Date(now))
  const cannot = ticket.parentId
    ? "A sub-ticket can't repeat"
    : ticket.subtickets || detail.tickets.some((other) => other.parentId === ticket.id)
      ? "A ticket with sub-tickets can't repeat"
      : null

  const runNow = async () => {
    setSending(true)
    await actions.repeatTicket(ticket.id)
    setSending(false)
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-1">
        <RepeatPicker
          value={repeat && { schedule: repeat.schedule, timeZone: repeat.timeZone, end: repeat.end }}
          runs={repeat?.runs}
          onChange={(next) => actions.updateTicket(ticket.id, { repeat: next })}
        >
          <Button
            variant="ghost"
            size="sm"
            disabled={cannot !== null}
            className={cn(triggerClass, 'w-auto max-w-full flex-auto', !repeat && 'text-muted-foreground')}
          >
            <RepeatIcon />
            <span className="truncate">{repeat ? formatSchedule(repeat.schedule) : "Doesn't repeat"}</span>
          </Button>
        </RepeatPicker>
        {repeat && ticket.columnId === detail.board.doneColumnId && (
          <Button
            variant="outline"
            size="xs"
            className="my-0.5 ml-2"
            disabled={sending}
            onClick={runNow}
            title="Send it back to be worked again now"
          >
            <RotateCwIcon />
            Run now
          </Button>
        )}
      </div>
      {(cannot ?? status) && <p className="px-2 pb-1 text-xs text-muted-foreground">{cannot ?? status?.text}</p>}
    </>
  )
}
