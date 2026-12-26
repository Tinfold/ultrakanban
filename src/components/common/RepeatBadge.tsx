import { RepeatIcon } from 'lucide-react'
import type { RepeatEnd, RepeatSchedule } from '@shared/domain'
import { swatch } from '@/lib/colors'
import { cronToSetDays, formatEnd, formatSchedule } from '@/lib/repeat'
import { cn } from '@/lib/utils'

interface RepeatBadgeProps {
  schedule: RepeatSchedule
  end: RepeatEnd | null
  /** Whether it has stopped repeating. */
  ended?: boolean
  /** When it runs next, for the tooltip. */
  nextRun?: string
  className?: string
}

/** That something repeats, and when: teal while it does, muted once its repeat has ended. */
export function RepeatBadge({ schedule, end, ended, nextRun, className }: RepeatBadgeProps) {
  const label = formatSchedule(schedule)
  const isExpression = schedule.kind === 'cron' && !cronToSetDays(schedule.expression)
  const repeats = [`Repeats: ${label}`, formatEnd(end)].filter(Boolean).join(', ')
  return (
    <span
      style={swatch('teal')}
      className={cn(
        'inline-flex h-5 max-w-full min-w-0 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium',
        ended ? 'bg-muted text-muted-foreground' : 'bg-(--swatch)/12 text-teal-700 dark:text-teal-300',
        className,
      )}
      title={nextRun ? `${repeats}\n${nextRun}` : repeats}
    >
      <RepeatIcon className="size-3 shrink-0" />
      <span className="truncate">
        <span className={cn(isExpression && 'font-mono')}>{label}</span>
        {ended && ' · ended'}
      </span>
    </span>
  )
}
