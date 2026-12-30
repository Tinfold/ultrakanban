import { useState } from 'react'
import { Link } from 'wouter'
import { limitLabel } from '@shared/guardrails'
import { RelativeTime } from '@/components/common/RelativeTime'
import { Button } from '@/components/ui/button'
import { useLimitHits } from '@/hooks/queries'
import { ticketRef } from '@/lib/format'
import { hitOutcome } from '@/lib/guardrails'
import { ticketHref } from '@/lib/overview'
import { cn } from '@/lib/utils'

const SHOWN = 8

/** The latest runs, over all boards, that hit a hardware limit. */
export function LimitHits() {
  const { data: hits, error } = useLimitHits()
  const [showAll, setShowAll] = useState(false)

  return (
    <section className="grid grid-cols-1 gap-2">
      <h3 className="text-sm font-medium">Recent limit hits</h3>
      {error && !hits ? (
        <p className="text-sm text-muted-foreground">Couldn’t load the hits: {error.message}</p>
      ) : hits && !hits.length ? (
        <p className="text-sm text-muted-foreground">No run has hit a limit.</p>
      ) : (
        hits && (
          <ol className="grid grid-cols-1 rounded-xl border bg-card">
            {(showAll ? hits : hits.slice(0, SHOWN)).map((hit) => (
              <li
                key={hit.id}
                className="grid gap-0.5 border-b px-4 py-2.5 text-xs text-muted-foreground last:border-0"
              >
                <Link
                  href={ticketHref({ id: hit.ticketId, boardId: hit.boardId })}
                  className="truncate text-sm hover:underline"
                >
                  <span className="font-mono text-xs">{ticketRef(hit.ticketNumber)}</span>{' '}
                  <span className="text-foreground">{hit.ticketTitle}</span>
                </Link>
                <span>
                  {hit.boardName} · <RelativeTime iso={hit.createdAt} />
                </span>
                <span>
                  Hit the {limitLabel(hit)} {hit.scope === 'run' ? 'for a single run' : 'for all runs together'} ·{' '}
                  <span className={cn(hit.stopped && 'text-amber-600 dark:text-amber-400')}>{hitOutcome(hit)}</span>
                </span>
              </li>
            ))}
            {hits.length > SHOWN && (
              <li className="px-2 py-1.5">
                <Button
                  variant="ghost"
                  size="xs"
                  className="text-muted-foreground"
                  onClick={() => setShowAll(!showAll)}
                >
                  {showAll ? 'Show fewer' : `Show all ${hits.length}`}
                </Button>
              </li>
            )}
          </ol>
        )
      )}
    </section>
  )
}
