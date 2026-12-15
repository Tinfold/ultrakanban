import { formatDateTime, formatRelative } from '@/lib/format'

/** A time as "3 hours ago", with the full date and time as its title. */
export function RelativeTime({ iso, className }: { iso: string; className?: string }) {
  return (
    <time dateTime={iso} title={formatDateTime(iso)} className={className}>
      {formatRelative(iso)}
    </time>
  )
}
