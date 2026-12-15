import { useQueryClient } from '@tanstack/react-query'
import {
  ArchiveXIcon,
  CircleCheckIcon,
  type LucideIcon,
  MessageSquareTextIcon,
  PenLineIcon,
  RefreshCwIcon,
} from 'lucide-react'
import { useCallback } from 'react'
import { toast } from 'sonner'
import type { Plan, PlanDetail, PlanStatus } from '@shared/domain'
import { queryKeys } from '@/hooks/queries'
import { errorMessage } from '@/lib/api'
import type { Thread } from '@/lib/plan-doc'

export const planRef = (plan: Pick<Plan, 'number'>) => `P${plan.number}`

/** How each status reads: on the plan's card, its page and the board's lane. */
export const PLAN_STATUS_META: Record<
  PlanStatus,
  { label: string; hint: string; icon: LucideIcon; className: string }
> = {
  drafting: {
    label: 'Drafting',
    hint: 'The agent is writing the first revision',
    icon: PenLineIcon,
    className: 'border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  },
  review: {
    label: 'Your review',
    hint: 'Comment on it and send your feedback, or approve it',
    icon: MessageSquareTextIcon,
    className: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  },
  revising: {
    label: 'Revising',
    hint: 'The agent is writing a new revision with your feedback',
    icon: RefreshCwIcon,
    className: 'border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  },
  applied: {
    label: 'Approved',
    hint: 'Its tickets are on the board',
    icon: CircleCheckIcon,
    className: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  },
  discarded: {
    label: 'Discarded',
    hint: 'Dropped; reopen it to take it up again',
    icon: ArchiveXIcon,
    className: 'border-border bg-muted text-muted-foreground',
  },
}

/** Whether a plan can still change: it isn't approved or discarded. */
export const isOpenPlan = (plan: Pick<Plan, 'status'>) => plan.status !== 'applied' && plan.status !== 'discarded'

/** Whether a plan waits for its agent: to draft it, or revise it. */
export const waitsForAgent = (plan: Pick<Plan, 'status'>) => plan.status === 'drafting' || plan.status === 'revising'

/**
 * Runs a change to a plan, then refreshes the plan, the board's plans and the board (approving creates tickets).
 * Shows what went wrong instead of throwing; answers undefined then.
 */
export function usePlanMutation() {
  const queryClient = useQueryClient()
  return useCallback(
    async <T>(plan: Pick<Plan, 'id' | 'boardId'>, call: () => Promise<T>): Promise<T | undefined> => {
      try {
        const result = await call()
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: queryKeys.plan(plan.id) }),
          queryClient.invalidateQueries({ queryKey: queryKeys.plans(plan.boardId) }),
          queryClient.invalidateQueries({ queryKey: queryKeys.board(plan.boardId) }),
        ])
        return result
      } catch (error) {
        toast.error(errorMessage(error))
        return undefined
      }
    },
    [queryClient],
  )
}

/** The id of the element a thread renders as, for links to it. */
export const threadElementId = (thread: Thread) => `thread-${thread.root.id}`

/** The element a proposed ticket renders as, for links to it. */
export const planTicketElementId = (key: string) => `plan-ticket-${key}`

/** Whether `author` is the agent of the plan: one of the authors of its revisions. */
export const isPlanAgent = (plan: PlanDetail, author: string) =>
  plan.revisions.some((revision) => revision.author === author || revision.author.split('/')[0] === author)
