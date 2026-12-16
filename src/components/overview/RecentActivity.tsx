import { useMemo, useState } from 'react'
import { Link } from 'wouter'
import type { OverviewActivity } from '@shared/domain'
import { UserAvatar } from '@/components/common/UserAvatar'
import { Button } from '@/components/ui/button'
import { formatDateTime, formatRelative, ticketRef } from '@/lib/format'
import { activityVerb, type ActivityGroup, mergeActivity, ticketHref } from '@/lib/overview'
import { cn } from '@/lib/utils'

/** The raw events of a merged entry, one per line, for its tooltip. */
const rawEvents = (group: ActivityGroup) =>
  group.events
    .map(
      (entry) =>
        `${formatDateTime(entry.createdAt)} ${entry.actor} ${activityVerb(entry)} ${ticketRef(group.ticket.number)}`,
    )
    .join('\n')

interface RecentActivityProps {
  /** Newest first. */
  activity: OverviewActivity[]
  /** The most entries to show, after merging. */
  limit?: number
  /** Offers to show the entries beyond `limit` too. */
  expandable?: boolean
  className?: string
}

export function RecentActivity({ activity, limit, expandable, className }: RecentActivityProps) {
  const [showAll, setShowAll] = useState(false)
  const all = useMemo(() => mergeActivity(activity), [activity])
  if (!all.length) return <p className="px-1 text-sm text-muted-foreground">No activity yet.</p>
  const groups = showAll ? all : all.slice(0, limit)

  return (
    <ol className={cn('grid grid-cols-1 content-start gap-2.5 rounded-xl border bg-card p-3', className)}>
      {groups.map((group) => (
        <li
          key={group.id}
          className="flex gap-2 text-xs text-muted-foreground"
          title={group.events.length > 1 ? rawEvents(group) : undefined}
        >
          <UserAvatar name={group.actor} size="xs" />
          <p className="min-w-0">
            <span className="font-medium text-foreground">{group.actor}</span> {group.verb}{' '}
            <Link href={ticketHref({ id: group.ticketId, boardId: group.ticket.boardId })} className="hover:underline">
              <span className="font-mono">{ticketRef(group.ticket.number)}</span>{' '}
              <span className="text-foreground">{group.ticket.title}</span>
            </Link>
            {group.column && <> · {group.column}</>}
            <span className="block">
              {group.ticket.boardName} ·{' '}
              <time dateTime={group.createdAt} title={formatDateTime(group.createdAt)}>
                {formatRelative(group.createdAt)}
              </time>
              {group.also.length > 0 && ` · also ${group.also.join(', ')}`}
            </span>
          </p>
        </li>
      ))}
      {expandable && limit !== undefined && all.length > limit && (
        <li>
          <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={() => setShowAll(!showAll)}>
            {showAll ? 'Show fewer' : `Show all ${all.length}`}
          </Button>
        </li>
      )}
    </ol>
  )
}
