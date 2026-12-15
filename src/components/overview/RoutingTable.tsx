import { DataTable, ROW, TD_NUM, TH_LEFT, TH_RIGHT, Muted } from '@/components/overview/DataTable'
import type { RoutingComparison, RoutingSourceStats } from '@shared/domain'
import { formatCost, plural } from '@/lib/format'
import { formatRoutingCost, ROUTING_LABELS, routingVerdict } from '@/lib/routing'

const percent = (rate: number | null) => (rate === null ? '—' : `${Math.round(rate * 100)}%`)

/** How a source's tickets were counted, for its row's tooltip. */
function countedDetail(source: RoutingSourceStats) {
  const lines = [
    `${source.worked} worked at the setting it picked`,
    `${source.tickets - source.worked} counted at the board's average for its pick`,
  ]
  if (source.source !== 'default') lines.push(`${source.picked} picked by it, the rest by the source it falls back to`)
  if (source.unmeasured) lines.push(`${source.unmeasured} left out: too few tickets decided at its pick`)
  return lines.join('\n')
}

/**
 * Cost per finished ticket of each routing source (Jev's picks, dry run or not, the similar-tickets suggestion and the
 * board default), on the tickets claimed since routing was recorded.
 */
export function RoutingTable({ routing }: { routing: RoutingComparison }) {
  return (
    <div className="grid gap-2">
      <DataTable
        head={
          <>
            <th scope="col" className={TH_LEFT}>
              Source
            </th>
            <th scope="col" className={TH_RIGHT}>
              Tickets
            </th>
            <th scope="col" className={TH_RIGHT}>
              Finished
            </th>
            <th scope="col" className={TH_RIGHT}>
              Success
            </th>
            <th scope="col" className={TH_RIGHT} title="Cost divided by success rate">
              Per finished ticket
            </th>
          </>
        }
      >
        {routing.sources.map((source) => (
          <tr key={source.source} className={ROW}>
            <th scope="row" className={TH_LEFT}>
              {ROUTING_LABELS[source.source]}
              {routing.verdict === source.source && (
                <span className="ml-1.5 text-xs font-normal text-muted-foreground">cheapest</span>
              )}
            </th>
            <td className={TD_NUM} title={countedDetail(source)}>
              {source.tickets}
            </td>
            <td className={TD_NUM}>{source.finished}</td>
            <td className={TD_NUM}>{percent(source.successRate)}</td>
            <td className={TD_NUM}>
              {source.costPerFinished === null ? <Muted>—</Muted> : formatRoutingCost(routing, source.costPerFinished)}
            </td>
          </tr>
        ))}
      </DataTable>
      <p className="text-xs text-muted-foreground">
        {routingVerdict(routing)} Tickets worked at another setting than a source picked count at the board’s average
        for its pick.
        {routing.jev.calls > 0 &&
          ` Jev was asked ${plural(routing.jev.calls, 'time')}, for ${formatCost(routing.jev.costUsd)} in all.`}
      </p>
    </div>
  )
}
