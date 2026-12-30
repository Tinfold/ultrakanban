import {
  CheckIcon,
  ChevronRightIcon,
  ClipboardListIcon,
  ClockIcon,
  LoaderCircleIcon,
  SquareKanbanIcon,
} from 'lucide-react'
import { type ReactNode, useState } from 'react'
import type { Activity, Ticket } from '@shared/domain'
import { Markdown } from '@/components/common/Markdown'
import { RelativeTime } from '@/components/common/RelativeTime'
import { UserAvatar } from '@/components/common/UserAvatar'
import { Button } from '@/components/ui/button'
import { useAgentServices, useTicketActivity, useTicketRuns } from '@/hooks/queries'
import { useNow } from '@/hooks/use-now'
import { type CreatePrefill, questionPrefill } from '@/lib/create-prefill'
import { type QuestionMessage, questionMessages, questionState } from '@/lib/question'
import { cn } from '@/lib/utils'
import { useBoardContext } from '../board/board-context'
import { ActivityList, CommentComposer, LiveRunItem } from './ActivityFeed'
import type { CreateRequest } from './CreateTicketDialog'

function Byline({ name, iso, verb }: { name: string; iso: string; verb?: string }) {
  return (
    <p className="flex min-w-0 items-center gap-2 text-xs">
      <UserAvatar name={name} size="xs" />
      <span className="truncate font-medium">{name}</span>
      {verb && <span className="text-muted-foreground">{verb}</span>}
      <RelativeTime iso={iso} className="shrink-0 text-muted-foreground" />
    </p>
  )
}

/** What an answer can be turned into: the create dialog's tabs that take it. */
const ANSWER_ACTIONS = [
  { mode: 'ticket', label: 'Make ticket', icon: SquareKanbanIcon },
  { mode: 'plan', label: 'Make plan', icon: ClipboardListIcon },
] as const

/** One comment of the conversation: an answer across the column, a follow-up set in from the other side. */
function Message({
  message: { entry, from },
  onMake,
}: {
  message: QuestionMessage
  onMake: (mode: keyof CreatePrefill, answer: string) => void
}) {
  return (
    <li
      className={cn(
        'grid min-w-0 gap-2 rounded-xl border px-4 py-3',
        from === 'agent' && 'bg-card',
        from === 'person' && 'ml-8 justify-self-end border-primary/20 bg-primary/8 sm:ml-20',
        from === 'loop' && 'border-dashed text-muted-foreground',
      )}
    >
      <Byline name={entry.actor} iso={entry.createdAt} />
      <Markdown className="min-w-0">{entry.data.body}</Markdown>
      {from === 'agent' && (
        <div className="flex flex-wrap gap-1.5">
          {ANSWER_ACTIONS.map(({ mode, label, icon: Icon }) => (
            <Button key={mode} type="button" size="xs" variant="outline" onClick={() => onMake(mode, entry.data.body)}>
              <Icon />
              {label}
            </Button>
          ))}
        </div>
      )}
    </li>
  )
}

/** The moves, assignments, plans and run records that aren't part of the conversation, folded away. */
function OtherActivity({ ticketId, activity }: { ticketId: string; activity: Activity[] }) {
  const { data: runs = [] } = useTicketRuns(ticketId)
  const [open, setOpen] = useState(false)

  return (
    <div className="grid gap-3">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1.5 justify-self-start rounded-md text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChevronRightIcon className={cn('size-3.5', open && 'rotate-90')} />
        {open ? 'Hide activity' : 'Show activity'}
      </button>
      {open && <ActivityList ticketId={ticketId} activity={activity} runs={runs} />}
    </div>
  )
}

/** Why no run has taken the question, or its follow-up, yet. */
function WaitingLine() {
  const { detail } = useBoardContext()
  const { data: services } = useAgentServices()
  const off = !detail.board.agentEnabled
    ? 'The board’s agent is off, so nothing answers this until it is switched on'
    : services?.paused
      ? 'Agents are switched off, so nothing answers this until they are switched on'
      : null

  return (
    <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
      <ClockIcon className="size-4 shrink-0" />
      {off ?? 'Waiting for the agent'}
    </p>
  )
}

/**
 * A question's dialog as a conversation: the question (the ticket's description), the answers and follow-ups in order,
 * what comes next, and the box that asks a follow-up. `editor` edits the question, until it is answered or while
 * `editing`; `children` go under that box, so they don't come between the question and its answers.
 */
export function QuestionThread({
  ticket,
  editor,
  editing,
  onCreateFrom,
  children,
}: {
  ticket: Ticket
  editor: ReactNode
  editing: boolean
  onCreateFrom: (request: CreateRequest) => void
  children: ReactNode
}) {
  const { detail, moveTicket } = useBoardContext()
  const { data: activity } = useTicketActivity(ticket.id)
  // Drops a run that went silent.
  const now = useNow(15_000)
  // Which of the editor and the finished question to show depends on the answers.
  if (!activity) return null

  const messages = questionMessages(detail, ticket, activity)
  const { answered, pending } = questionState(detail, ticket, messages, now)
  const created = activity.find((entry) => entry.type === 'created')
  const { reviewColumnId, doneColumnId } = detail.board
  const open = answered && ticket.columnId === reviewColumnId

  return (
    <div className="grid min-w-0 content-start gap-5">
      <section aria-label="Question" className="grid min-w-0 gap-2">
        {created && <Byline name={created.actor} iso={created.createdAt} verb="asked" />}
        {!answered || editing
          ? editor
          : ticket.description && <Markdown className="min-w-0">{ticket.description}</Markdown>}
      </section>
      {messages.length > 0 && (
        <ol aria-label="Answers and follow-ups" className="grid min-w-0 gap-3">
          {messages.map((message) => (
            <Message
              key={message.entry.id}
              message={message}
              onMake={(mode, answer) => onCreateFrom({ mode, prefill: questionPrefill(mode, ticket, answer) })}
            />
          ))}
        </ol>
      )}
      {pending === 'answering' && ticket.run && (
        <div className="grid gap-2">
          <p role="status" className="flex items-center gap-2 text-sm font-medium">
            <LoaderCircleIcon className="size-4 shrink-0 animate-spin text-emerald-600 dark:text-emerald-400" />
            Answering…
          </p>
          <ol>
            <LiveRunItem ticketId={ticket.id} agent={ticket.assignee} run={ticket.run} defaultOpen />
          </ol>
        </div>
      )}
      {pending === 'waiting' && <WaitingLine />}
      <CommentComposer
        ticketId={ticket.id}
        pullRequest={ticket.pullRequest}
        run={ticket.run}
        placeholder={open ? 'Ask a follow-up…' : undefined}
        submitLabel={open ? 'Ask' : undefined}
      >
        {open && doneColumnId && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            title="Close the question: move it to the done column"
            onClick={() => moveTicket(ticket.id, doneColumnId)}
          >
            <CheckIcon />
            Done
          </Button>
        )}
      </CommentComposer>
      {children}
      <OtherActivity ticketId={ticket.id} activity={activity.filter((entry) => entry.type !== 'comment')} />
    </div>
  )
}
