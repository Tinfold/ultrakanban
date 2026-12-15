import { DataTable, ROW, TD_NUM, TH_RIGHT, TH_STICKY, Muted } from '@/components/overview/DataTable'
import { ArrowDownIcon } from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
import { Link } from 'wouter'
import type { OverviewTicketUsage } from '@shared/domain'
import { ColorDot } from '@/components/common/TagChip'
import { Button } from '@/components/ui/button'
import { formatCost, formatTokens, ticketRef } from '@/lib/format'
import { sortTicketUsage, ticketHref, type UsageSort, usageByTag } from '@/lib/overview'
import { cn } from '@/lib/utils'

/** Tickets listed before "Show all". */
const TOP = 10

export type UsageGrouping = 'tickets' | 'tags'

interface TicketUsageTableProps {
  tickets: OverviewTicketUsage[]
  grouping: UsageGrouping
}

function SortHeader({
  sort,
  current,
  onSort,
  children,
}: {
  sort: UsageSort
  current: UsageSort
  onSort: (sort: UsageSort) => void
  children: ReactNode
}) {
  const active = sort === current
  return (
    <th scope="col" className={TH_RIGHT} aria-sort={active ? 'descending' : undefined}>
      <button
        type="button"
        onClick={() => onSort(sort)}
        className={cn('inline-flex items-center gap-1 hover:text-foreground', active && 'text-foreground')}
      >
        {children}
        {active && <ArrowDownIcon className="size-3" />}
      </button>
    </th>
  )
}

export function TicketUsageTable({ tickets, grouping }: TicketUsageTableProps) {
  const [sort, setSort] = useState<UsageSort>('tokens')
  const [showAll, setShowAll] = useState(false)
  const sorted = useMemo(() => sortTicketUsage(tickets, sort), [tickets, sort])
  const tags = useMemo(() => usageByTag(tickets, sort), [tickets, sort])

  if (tickets.length === 0) {
    return (
      <p className="rounded-xl border bg-card px-3 py-6 text-center text-sm text-muted-foreground">No agent runs</p>
    )
  }

  const header = (label: string) => (
    <th scope="col" className={TH_STICKY}>
      {label}
    </th>
  )
  const sortHeaders = (suffix: string) => (
    <>
      <SortHeader sort="tokens" current={sort} onSort={setSort}>
        Tokens{suffix}
      </SortHeader>
      <SortHeader sort="cost" current={sort} onSort={setSort}>
        Cost{suffix}
      </SortHeader>
      <SortHeader sort="runs" current={sort} onSort={setSort}>
        Runs{suffix}
      </SortHeader>
    </>
  )
  const usageCells = (usage: OverviewTicketUsage['usage']) => (
    <>
      <td className={TD_NUM} title={`${Math.round(usage.tokens).toLocaleString()} tokens`}>
        {formatTokens(usage.tokens)}
      </td>
      <td className={TD_NUM}>{usage.costUsd === null ? <Muted>—</Muted> : formatCost(usage.costUsd)}</td>
      <td className={TD_NUM}>{Number(usage.runs.toFixed(1))}</td>
    </>
  )

  if (grouping === 'tags') {
    return (
      <DataTable
        head={
          <>
            {header('Tag')}
            <th scope="col" className="px-3 py-2 text-right font-medium">
              Tickets
            </th>
            {sortHeaders(' / ticket')}
          </>
        }
      >
        {tags.map((group) => (
          <tr key={group.tag?.name ?? ''} className={ROW}>
            <th scope="row" className={TH_STICKY}>
              {group.tag ? (
                <span className="inline-flex items-center gap-1.5">
                  <ColorDot color={group.tag.color} />
                  {group.tag.name}
                </span>
              ) : (
                <span className="text-muted-foreground">No tags</span>
              )}
            </th>
            <td className={TD_NUM}>{group.tickets}</td>
            {usageCells(group.perTicket)}
          </tr>
        ))}
      </DataTable>
    )
  }

  const shown = showAll ? sorted : sorted.slice(0, TOP)
  return (
    <DataTable
      footer={
        sorted.length > TOP && (
          <div className="border-t px-3 py-1.5">
            <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={() => setShowAll(!showAll)}>
              {showAll ? 'Show fewer' : `Show all ${sorted.length}`}
            </Button>
          </div>
        )
      }
      head={
        <>
          {header('Ticket')}
          {sortHeaders('')}
        </>
      }
    >
      {shown.map((ticket) => (
        <tr key={ticket.id} className={ROW}>
          <th
            scope="row"
            className="sticky left-0 max-w-[28rem] bg-card px-3 py-2 text-left font-normal sm:static sm:bg-transparent"
          >
            <Link href={ticketHref(ticket)} className="flex min-w-0 items-baseline gap-1.5 hover:underline">
              <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{ticketRef(ticket.number)}</span>
              <span className="truncate font-medium">{ticket.title}</span>
            </Link>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
              <span>
                {ticket.boardName} · {ticket.column}
              </span>
              {ticket.tags.map((tag) => (
                <span key={tag.id} className="inline-flex items-center gap-1">
                  <ColorDot color={tag.color} className="size-1.5" />
                  {tag.name}
                </span>
              ))}
            </div>
          </th>
          {usageCells(ticket.usage)}
        </tr>
      ))}
    </DataTable>
  )
}
