import { ChevronDownIcon, ChevronRightIcon, ClipboardListIcon, PanelLeftCloseIcon, PlusIcon } from 'lucide-react'
import { useState } from 'react'
import type { Plan } from '@shared/domain'
import { Button } from '@/components/ui/button'
import { usePlans } from '@/hooks/queries'
import { useStoredState } from '@/hooks/use-stored-state'
import { storageKeys } from '@/lib/storage'
import { PlanCard } from './PlanCard'
import { isOpenPlan } from './plan-utils'

/** Plans waiting for a person come first, then those the agent is on, newest first within each. */
const ORDER = { review: 0, revising: 1, drafting: 2, applied: 3, discarded: 4 } as const
const byUrgency = (a: Plan, b: Plan) => ORDER[a.status] - ORDER[b.status] || b.number - a.number

/** How many closed plans the lane lists before "Show all". */
const CLOSED_SHOWN = 5

/**
 * The board's plans, in a violet lane before its columns: those still being worked out on top, approved and discarded
 * ones folded away below. Nothing when the board has no plans; it folds to a narrow strip.
 */
export function PlansLane({ boardId, onNewPlan }: { boardId: string; onNewPlan: () => void }) {
  const { data: plans = [] } = usePlans(boardId)
  const [collapsed, setCollapsed] = useStoredState(storageKeys.plansLaneFolded(boardId), false)
  const [showClosed, setShowClosed] = useState(false)
  const [showAllClosed, setShowAllClosed] = useState(false)
  if (plans.length === 0) return null

  const open = plans.filter(isOpenPlan).sort(byUrgency)
  const closed = plans.filter((plan) => !isOpenPlan(plan)).sort(byUrgency)
  const waiting = open.filter((plan) => plan.status === 'review').length

  if (collapsed) {
    return (
      <button
        type="button"
        onClick={() => setCollapsed(false)}
        title="Show plans"
        className="flex max-h-full w-9 shrink-0 flex-col items-center gap-2 rounded-xl border border-dashed border-violet-500/40 bg-violet-500/5 py-3 text-violet-700 hover:bg-violet-500/10 dark:text-violet-300"
      >
        <ClipboardListIcon className="size-4" />
        <span className="text-xs font-semibold [writing-mode:vertical-rl]">Plans</span>
        {waiting > 0 && (
          <span className="grid size-5 place-items-center rounded-full bg-amber-500 text-[10px] font-semibold text-white tabular-nums">
            {waiting}
          </span>
        )}
      </button>
    )
  }

  return (
    <section
      aria-label="Plans"
      className="flex max-h-full w-[calc(100vw-3rem)] shrink-0 snap-center flex-col rounded-xl border border-dashed border-violet-500/40 bg-violet-500/[0.04] sm:w-72"
    >
      <header className="flex h-11 shrink-0 items-center gap-2 px-3">
        <ClipboardListIcon className="size-4 text-violet-600 dark:text-violet-400" />
        <h2 className="text-[13px] font-semibold">Plans</h2>
        <span className="text-xs text-muted-foreground tabular-nums">{open.length}</span>
        <div className="ml-auto flex items-center">
          <Button variant="ghost" size="icon-xs" aria-label="New plan" title="New plan (P)" onClick={onNewPlan}>
            <PlusIcon />
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Fold plans"
            title="Fold plans"
            onClick={() => setCollapsed(true)}
          >
            <PanelLeftCloseIcon />
          </Button>
        </div>
      </header>
      <div className="grid min-h-0 grid-cols-1 gap-2 overflow-y-auto px-2 pb-2">
        {open.map((plan) => (
          <PlanCard key={plan.id} plan={plan} />
        ))}
        {open.length === 0 && (
          <button
            type="button"
            onClick={onNewPlan}
            className="rounded-lg border border-dashed border-violet-500/30 px-3 py-4 text-center text-xs text-muted-foreground hover:border-violet-500/60 hover:text-foreground"
          >
            No plan in the works. Describe a goal and the agent breaks it into epics and tickets for you to approve.
          </button>
        )}
        {closed.length > 0 && (
          <div className="grid grid-cols-1 gap-2">
            <button
              type="button"
              onClick={() => setShowClosed(!showClosed)}
              className="flex items-center gap-1 px-1 pt-1 text-left text-xs text-muted-foreground hover:text-foreground"
            >
              {showClosed ? <ChevronDownIcon className="size-3.5" /> : <ChevronRightIcon className="size-3.5" />}
              Approved and discarded
              <span className="tabular-nums">({closed.length})</span>
            </button>
            {showClosed && (
              <div className="grid grid-cols-1 gap-2">
                {(showAllClosed ? closed : closed.slice(0, CLOSED_SHOWN)).map((plan) => (
                  <PlanCard key={plan.id} plan={plan} compact={plan.status === 'discarded'} />
                ))}
                {!showAllClosed && closed.length > CLOSED_SHOWN && (
                  <Button variant="ghost" size="sm" onClick={() => setShowAllClosed(true)}>
                    Show all {closed.length}
                  </Button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
