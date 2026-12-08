import type { PlanStatus } from '@shared/domain'
import { cn } from '@/lib/utils'
import { PLAN_STATUS_META } from './plan-utils'

export function PlanStatusBadge({ status, className }: { status: PlanStatus; className?: string }) {
  const { label, hint, icon: Icon, className: tone } = PLAN_STATUS_META[status]
  return (
    <span
      title={hint}
      className={cn(
        'inline-flex h-5 shrink-0 items-center gap-1 rounded-full border px-2 text-[11px] font-medium',
        tone,
        className,
      )}
    >
      <Icon className="size-3" />
      {label}
    </span>
  )
}
