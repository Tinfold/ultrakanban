import { MinusIcon, PencilIcon, PlusIcon } from 'lucide-react'
import { Fragment, useState } from 'react'
import type { PlanRevision } from '@shared/domain'
import { proposalChanges } from '@shared/plans'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { diffLines, withContext } from '@/lib/plan-doc'
import { cn } from '@/lib/utils'
import { planTicketElementId } from './plan-utils'

const FIELD_LABELS: Record<string, string> = {
  blockedBy: 'blockers',
  agentModel: 'model',
  agentEffort: 'effort',
}

/**
 * What changed between two revisions of a plan: the tickets it adds, drops and changes, then its write-up as a diff.
 * Compares the revision shown with the one before it, or another picked.
 */
export function PlanChanges({
  revisions,
  revision,
  onShowTicket,
}: {
  revisions: PlanRevision[]
  revision: PlanRevision
  onShowTicket: (key: string) => void
}) {
  const earlier = revisions.filter((r) => r.number < revision.number)
  const [baseNumber, setBaseNumber] = useState(earlier.at(-1)?.number ?? null)
  const [whole, setWhole] = useState(false)
  const base = earlier.find((r) => r.number === baseNumber) ?? earlier.at(-1)
  // The React compiler memoizes these.
  const changes = base && proposalChanges(base.proposal, revision.proposal)
  const diff = base ? diffLines(base.body, revision.body) : []
  const shown = whole ? diff : withContext(diff)

  if (!base || !changes) {
    return <p className="py-8 text-center text-sm text-muted-foreground">This is the first revision.</p>
  }
  const titleOf = (key: string, from: PlanRevision) => from.proposal.tickets.find((t) => t.key === key)?.title ?? key
  const added = diff.filter((line) => line.kind === 'added').length
  const removed = diff.filter((line) => line.kind === 'removed').length
  const nothing = !changes.added.length && !changes.removed.length && !changes.changed.length

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">Comparing revision</span>
        <Select value={String(base.number)} onValueChange={(value) => setBaseNumber(Number(value))}>
          <SelectTrigger size="sm" className="w-auto">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {earlier.map((r) => (
              <SelectItem key={r.number} value={String(r.number)}>
                {r.number}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="text-muted-foreground">with revision {revision.number}</span>
      </div>

      <section className="grid gap-1.5 rounded-lg border bg-card p-3">
        <h3 className="text-sm font-semibold">Tickets</h3>
        {nothing && <p className="text-xs text-muted-foreground">The tickets are the same.</p>}
        <ul className="grid gap-1 text-sm">
          {changes.added.map((key) => (
            <li key={`a-${key}`} className="flex items-center gap-2">
              <PlusIcon className="size-3.5 shrink-0 text-emerald-600" />
              <button type="button" className="font-mono text-xs hover:underline" onClick={() => onShowTicket(key)}>
                {key}
              </button>
              <span className="truncate">{titleOf(key, revision)}</span>
            </li>
          ))}
          {changes.removed.map((key) => (
            <li key={`r-${key}`} className="flex items-center gap-2 text-muted-foreground">
              <MinusIcon className="size-3.5 shrink-0 text-red-600" />
              <span className="font-mono text-xs">{key}</span>
              <span className="truncate line-through">{titleOf(key, base)}</span>
            </li>
          ))}
          {changes.changed.map(({ key, fields }) => (
            <li key={`c-${key}`} className="flex items-center gap-2">
              <PencilIcon className="size-3.5 shrink-0 text-amber-600" />
              <a
                href={`#${planTicketElementId(key)}`}
                className="font-mono text-xs hover:underline"
                onClick={(event) => {
                  event.preventDefault()
                  onShowTicket(key)
                }}
              >
                {key}
              </a>
              <span className="truncate">{titleOf(key, revision)}</span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {fields.map((field) => FIELD_LABELS[field] ?? field).join(', ')}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="overflow-hidden rounded-lg border bg-card">
        <header className="flex items-center gap-2 border-b bg-muted/50 px-3 py-2 text-sm">
          <h3 className="font-semibold">Write-up</h3>
          <span className="text-xs text-emerald-700 tabular-nums dark:text-emerald-300">+{added}</span>
          <span className="text-xs text-red-700 tabular-nums dark:text-red-300">−{removed}</span>
          <Button variant="ghost" size="xs" className="ml-auto" onClick={() => setWhole(!whole)}>
            {whole ? 'Only the changes' : 'Whole write-up'}
          </Button>
        </header>
        {added + removed === 0 ? (
          <p className="px-3 py-4 text-xs text-muted-foreground">The write-up is the same.</p>
        ) : (
          <table className="w-full border-collapse font-mono text-xs">
            <tbody>
              {shown.map((line, index) =>
                line === null ? (
                  <tr key={`gap-${index}`} className="bg-sky-500/5 text-muted-foreground">
                    <td colSpan={3} className="px-3 py-0.5 select-none">
                      ⋯
                    </td>
                  </tr>
                ) : (
                  <Fragment key={index}>
                    <tr
                      className={cn(
                        line.kind === 'added' && 'bg-emerald-500/10',
                        line.kind === 'removed' && 'bg-red-500/10',
                      )}
                    >
                      <td className="w-10 px-2 text-right text-muted-foreground/70 select-none">
                        {line.oldLine ?? ''}
                      </td>
                      <td className="w-10 px-2 text-right text-muted-foreground/70 select-none">
                        {line.newLine ?? ''}
                      </td>
                      <td className="px-2 py-px [overflow-wrap:anywhere] whitespace-pre-wrap">
                        <span className="mr-2 text-muted-foreground select-none">
                          {line.kind === 'added' ? '+' : line.kind === 'removed' ? '−' : ' '}
                        </span>
                        {line.text}
                      </td>
                    </tr>
                  </Fragment>
                ),
              )}
            </tbody>
          </table>
        )}
      </section>
    </div>
  )
}
