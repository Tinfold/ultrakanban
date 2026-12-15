import { CircleAlertIcon, ClipboardCheckIcon, LayersIcon } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import type { PlanDetail, PlanRevision } from '@shared/domain'
import { planEpicKey, withoutTickets } from '@shared/plans'
import { ColorDot } from '@/components/common/TagChip'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useActor } from '@/hooks/use-actor'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useBoardContext } from '../board/board-context'
import { ColumnPicker } from '../ticket/pickers'
import { planRef, usePlanMutation } from './plan-utils'

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

/**
 * Approving a plan: what it creates (tickets, epics, tags, blockers) and in which column, with tickets that can be left
 * out. Warns about open threads and unsent drafts, which approving leaves behind.
 */
export function ApprovePlanDialog({
  plan,
  latest,
  open,
  onOpenChange,
}: {
  plan: PlanDetail
  latest: PlanRevision
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { detail, columnsById } = useBoardContext()
  const mutate = usePlanMutation()
  const [actor] = useActor()
  const [columnId, setColumnId] = useState(plan.targetColumnId ?? detail.columns[0]?.id ?? '')
  const [excluded, setExcluded] = useState<Set<string>>(new Set())
  const [approving, setApproving] = useState(false)
  const column = columnsById.get(columnId)

  const proposal = useMemo(() => withoutTickets(latest.proposal, excluded), [latest.proposal, excluded])
  const summary = useMemo(() => {
    const boardEpics = new Set(detail.epics.map((epic) => epic.title.toLowerCase()))
    const boardTags = new Set(detail.tags.map((tag) => tag.name.toLowerCase()))
    const epics = proposal.epics.filter((epic) => !boardEpics.has(epic.title.toLowerCase())).length
    const tags = new Set(
      proposal.tickets.flatMap((t) => t.tags.map((tag) => tag.toLowerCase())).filter((tag) => !boardTags.has(tag)),
    ).size
    const blockers = proposal.tickets.reduce((count, t) => count + t.blockedBy.length, 0)
    const subtickets = proposal.tickets.filter((t) => t.parent).length
    return { epics, reused: proposal.epics.length - epics, tags, blockers, subtickets }
  }, [proposal, detail.epics, detail.tags])
  // Tickets that lose a blocker or their parent because it is left out.
  const loosened = latest.proposal.tickets.filter(
    (t) => !excluded.has(t.key) && [...t.blockedBy, t.parent ?? ''].some((key) => excluded.has(key)),
  )
  const drafts = plan.comments.filter((c) => c.pending && c.author === actor).length
  const count = proposal.tickets.length

  const toggle = (key: string) =>
    setExcluded((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  const approve = async () => {
    setApproving(true)
    const applied = await mutate(plan, () =>
      api.applyPlan(plan.id, { revision: latest.number, column: columnId || undefined, exclude: [...excluded] }),
    )
    setApproving(false)
    if (!applied) return
    onOpenChange(false)
    toast.success(`Plan ${planRef(plan)} approved: ${plural(applied.tickets.length, 'ticket')} created`)
  }

  const epicTitle = (ref: string | null) => {
    const key = planEpicKey(latest.proposal, ref)
    return latest.proposal.epics.find((epic) => epic.key === key)?.title ?? ref
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-4 border-violet-500/40 sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ClipboardCheckIcon className="size-5 text-violet-600 dark:text-violet-400" />
            Approve plan {planRef(plan)}?
          </DialogTitle>
          <DialogDescription>
            Revision {latest.number} goes on the board as it is: its tickets, their epics, tags, sub-tickets and
            blockers. The board’s agent then works them in order.
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
          {[
            [count, count === 1 ? 'ticket' : 'tickets'],
            [
              summary.epics,
              `new ${summary.epics === 1 ? 'epic' : 'epics'}${summary.reused ? ` (+${summary.reused} reused)` : ''}`,
            ],
            [summary.tags, summary.tags === 1 ? 'new tag' : 'new tags'],
            [summary.blockers, summary.blockers === 1 ? 'blocker' : 'blockers'],
          ].map(([value, label]) => (
            <div key={label} className="grid gap-0.5 rounded-lg border bg-violet-500/5 px-3 py-2">
              <span className="text-lg leading-none font-semibold tabular-nums">{value}</span>
              <span className="text-[11px] text-muted-foreground">{label}</span>
            </div>
          ))}
        </div>

        <div className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">Create them in</span>
          <ColumnPicker value={columnId} onChange={setColumnId}>
            <Button variant="outline" size="sm">
              {column && <ColorDot color={column.color} />}
              {column?.name}
            </Button>
          </ColumnPicker>
        </div>

        <div className="grid gap-1.5">
          <div className="flex items-center text-xs text-muted-foreground">
            <span>Uncheck tickets to leave them out</span>
            {excluded.size > 0 && (
              <Button variant="ghost" size="xs" className="ml-auto" onClick={() => setExcluded(new Set())}>
                Take all
              </Button>
            )}
          </div>
          <ul className="grid max-h-64 gap-0.5 overflow-y-auto rounded-lg border p-1">
            {latest.proposal.tickets.map((ticket) => {
              const out = excluded.has(ticket.key)
              const epic = epicTitle(ticket.epic)
              return (
                <li key={ticket.key}>
                  <label
                    className={cn(
                      'flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-muted',
                      out && 'text-muted-foreground line-through',
                      ticket.parent && 'pl-6',
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={!out}
                      onChange={() => toggle(ticket.key)}
                      className="accent-violet-600"
                    />
                    <span className="font-mono text-[11px] text-violet-700 dark:text-violet-300">{ticket.key}</span>
                    <span className="min-w-0 flex-1 truncate">{ticket.title}</span>
                    {epic && (
                      <span className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
                        <LayersIcon className="size-3" />
                        {epic}
                      </span>
                    )}
                  </label>
                </li>
              )
            })}
          </ul>
        </div>

        {(loosened.length > 0 || plan.openThreads > 0 || drafts > 0 || plan.status !== 'review') && (
          <ul className="grid gap-1 rounded-lg border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
            {plan.status !== 'review' && (
              <li className="flex gap-1.5">
                <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
                Feedback is waiting for the agent: approving now goes ahead without its next revision.
              </li>
            )}
            {loosened.length > 0 && (
              <li className="flex gap-1.5">
                <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
                {loosened.map((t) => t.key).join(', ')} {loosened.length === 1 ? 'loses' : 'lose'} a blocker or parent
                you left out.
              </li>
            )}
            {plan.openThreads > 0 && (
              <li className="flex gap-1.5">
                <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
                {plural(plan.openThreads, 'comment thread')} {plan.openThreads === 1 ? 'is' : 'are'} still open.
              </li>
            )}
            {drafts > 0 && (
              <li className="flex gap-1.5">
                <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
                Your {plural(drafts, 'draft comment')} {drafts === 1 ? 'is' : 'are'} dropped: send them first to have
                the agent revise the plan.
              </li>
            )}
          </ul>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            onClick={approve}
            disabled={approving || count === 0}
            className="bg-violet-600 text-white hover:bg-violet-600/90"
          >
            <ClipboardCheckIcon />
            Approve and create {plural(count, 'ticket')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
