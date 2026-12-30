import { LoaderCircleIcon, MessageSquareReplyIcon } from 'lucide-react'
import type { Ticket } from '@shared/domain'
import { useBoardContext } from '@/components/board/board-context'
import { useNow } from '@/hooks/use-now'
import { questionBadge } from '@/lib/question'

/** Whether a question's card is being answered or has its answer. Nothing for other tickets. */
export function QuestionBadge({ ticket }: { ticket: Ticket }) {
  const { detail } = useBoardContext()
  const badge = questionBadge(detail, ticket, useNow(15_000))
  if (badge === 'answering') {
    return (
      <span className="flex shrink-0 items-center gap-1 text-emerald-600 dark:text-emerald-400">
        <LoaderCircleIcon className="animate-spin" />
        Answering…
      </span>
    )
  }
  if (badge !== 'answered') return null
  return (
    <span className="flex shrink-0 items-center gap-1 text-emerald-600 dark:text-emerald-400">
      <MessageSquareReplyIcon />
      Answered
    </span>
  )
}
