import { CircleAlertIcon, ClipboardListIcon, HelpCircleIcon, MessagesSquareIcon } from 'lucide-react'
import { Link } from 'wouter'
import {
  AGENT_IDLE_MINUTES,
  AGENT_RUN_STALLED_MINUTES,
  PLAN_MAX_ATTEMPTS,
  type Plan,
  type PlanRun,
} from '@shared/domain'
import { planUrl } from '@shared/plans'
import { useNow } from '@/hooks/use-now'
import { formatDuration, formatTokens, formatUsageShort } from '@/lib/format'
import { cn } from '@/lib/utils'
import { PlanStatusBadge } from './PlanStatusBadge'
import { planRef } from './plan-utils'

/** The agent run working on a plan: for how long, its tokens and its step; or that its heartbeats stopped. */
export function PlanRunLine({ run, className }: { run: PlanRun; className?: string }) {
  const now = useNow(15_000)
  const silentMs = now - Date.parse(run.seenAt)
  if (silentMs >= AGENT_IDLE_MINUTES * 60_000) return null
  const stalled = silentMs >= AGENT_RUN_STALLED_MINUTES * 60_000
  const stopping = !!run.stopRequested
  const elapsed = formatDuration(now - Date.parse(run.startedAt))
  return (
    <div
      className={cn(
        'flex min-w-0 items-center gap-1.5 text-[11px]',
        stalled || stopping ? 'text-amber-600 dark:text-amber-400' : 'text-sky-600 dark:text-sky-400',
        className,
      )}
      title={`${run.agent} has worked on it for ${elapsed}${run.tokens !== null ? `, ${formatTokens(run.tokens)} tokens so far` : ''}${run.step ? `: ${run.step}` : ''}`}
    >
      <span className="relative flex size-2 shrink-0">
        {!stalled && !stopping && <span className="absolute inset-0 animate-ping rounded-full bg-current opacity-60" />}
        <span className="relative size-2 rounded-full bg-current" />
      </span>
      <span className="shrink-0 font-medium tabular-nums">
        {stopping ? 'Stopping…' : stalled ? `No heartbeat for ${formatDuration(silentMs)}` : elapsed}
      </span>
      {run.tokens !== null && !stopping && (
        <span className="shrink-0 text-muted-foreground tabular-nums">{formatTokens(run.tokens)}</span>
      )}
      {run.step && !stalled && !stopping && <span className="min-w-0 truncate text-muted-foreground">{run.step}</span>}
    </div>
  )
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

/**
 * A plan on the board: a violet card with a folded corner, so it reads as a document rather than a ticket. It links to
 * the plan's page.
 */
export function PlanCard({ plan, compact = false }: { plan: Plan; compact?: boolean }) {
  const stuck = plan.failures >= PLAN_MAX_ATTEMPTS
  const progress = plan.progress
  return (
    <Link
      href={planUrl(plan.boardId, plan.id)}
      className={cn(
        'group/plan relative block rounded-lg border border-violet-500/35 bg-card px-3 py-2.5 text-card-foreground shadow-xs transition-[border-color,box-shadow,transform]',
        'hover:-translate-y-px hover:border-violet-500/60 hover:shadow-md focus-visible:ring-2 focus-visible:ring-violet-500/50 focus-visible:outline-none',
        // The folded corner: the card's top right is cut away, and a triangle in the plan's color sits over it.
        '[clip-path:polygon(0_0,calc(100%-14px)_0,100%_14px,100%_100%,0_100%)]',
        'before:absolute before:top-0 before:right-0 before:size-3.5 before:rounded-bl-[3px] before:bg-violet-500/30 before:content-[""]',
        'bg-gradient-to-b from-violet-500/[0.07] to-transparent',
        !compact && 'min-h-20',
        plan.status === 'discarded' && 'opacity-60',
      )}
    >
      <div className="flex items-center gap-1.5 pr-3">
        <ClipboardListIcon className="size-3.5 shrink-0 text-violet-600 dark:text-violet-400" />
        <span className="font-mono text-[11px] text-violet-700/80 dark:text-violet-300/80">{planRef(plan)}</span>
        <PlanStatusBadge status={plan.status} className="ml-auto" />
      </div>
      <p className="mt-1.5 line-clamp-3 text-[13px] leading-snug font-medium text-pretty break-words">{plan.title}</p>
      {!compact && (
        <>
          {plan.run && <PlanRunLine run={plan.run} className="mt-2" />}
          {stuck && (
            <p
              className="mt-2 flex items-center gap-1 text-[11px] text-red-600 dark:text-red-400"
              title={plan.lastError ?? undefined}
            >
              <CircleAlertIcon className="size-3 shrink-0" />
              <span className="truncate">Failed {plan.failures} times: retry it on its page</span>
            </p>
          )}
          {progress && progress.total > 0 && (
            <div className="mt-2 grid gap-1">
              <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-emerald-500 transition-[width]"
                  style={{ width: `${(progress.done / progress.total) * 100}%` }}
                />
              </div>
              <span className="text-[11px] text-muted-foreground tabular-nums">
                {progress.done} of {plural(progress.total, 'ticket')} done
              </span>
            </div>
          )}
          {(plan.counts || plan.openThreads > 0 || plan.usage.runs > 0) && plan.status !== 'applied' && (
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground [&_svg]:size-3">
              {plan.counts && (
                <span title={`Revision ${plan.revision}`}>
                  {plural(plan.counts.tickets, 'ticket')}
                  {plan.counts.epics > 0 && ` · ${plural(plan.counts.epics, 'epic')}`}
                </span>
              )}
              {plan.counts && plan.counts.questions > 0 && (
                <span className="flex items-center gap-1 text-amber-600 dark:text-amber-400" title="The agent asks">
                  <HelpCircleIcon />
                  {plan.counts.questions}
                </span>
              )}
              {plan.openThreads > 0 && (
                <span className="flex items-center gap-1" title="Open comment threads">
                  <MessagesSquareIcon />
                  {plan.openThreads}
                </span>
              )}
              {plan.usage.runs > 0 && (
                <span className="ml-auto tabular-nums" title="What drafting it has used">
                  {formatUsageShort(plan.usage)}
                </span>
              )}
            </div>
          )}
        </>
      )}
    </Link>
  )
}
