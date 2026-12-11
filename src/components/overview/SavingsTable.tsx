import { DataTable, TD_NUM, TH_LEFT, TH_RIGHT } from '@/components/overview/DataTable'
import { formatCost } from '@/lib/format'
import { saved, savedShare, type Savings, type SavingsSource, type SavingsTotals } from '@/lib/overview'

const SOURCES: { source: SavingsSource; label: string; detail: string }[] = [
  { source: 'ultrakanban', label: 'ultrakanban', detail: 'The board’s default and the similar-tickets suggestion' },
  { source: 'ticket', label: 'Set by hand', detail: 'A model and effort set on the ticket' },
  { source: 'jev', label: 'Jev', detail: 'Runs at the setting Jev picked, and Jev’s own requests' },
  { source: 'unknown', label: 'Unknown', detail: 'Older runs, and runs without a ticket' },
]

function Row({
  label,
  detail,
  totals,
  total,
}: {
  label: string
  detail?: string
  totals: SavingsTotals
  total?: boolean
}) {
  return (
    <tr className={total ? 'bg-muted/30 font-medium' : 'border-b hover:bg-muted/50'}>
      <th scope="row" className={TH_LEFT}>
        {label}
        {detail && <span className="block text-xs font-normal text-muted-foreground">{detail}</span>}
      </th>
      <td className={TD_NUM}>{totals.runs}</td>
      <td className={TD_NUM} title={totals.jevUsd > 0 ? `${formatCost(totals.jevUsd)} of it on Jev` : undefined}>
        {formatCost(totals.actualUsd)}
      </td>
      <td className={TD_NUM}>{formatCost(totals.opusUsd)}</td>
      <td className={TD_NUM}>{formatCost(saved(totals))}</td>
      <td className={TD_NUM}>{savedShare(totals)}</td>
    </tr>
  )
}

/** What runs cost against the same tokens on Opus, by who picked their model and effort. */
export function SavingsTable({ savings }: { savings: Savings }) {
  return (
    <DataTable
      head={
        <>
          <th scope="col" className={TH_LEFT}>
            Routed by
          </th>
          {['Runs', 'Spent', 'On Opus', 'Saved', 'Share'].map((label) => (
            <th key={label} scope="col" className={TH_RIGHT}>
              {label}
            </th>
          ))}
        </>
      }
    >
      {SOURCES.map(({ source, label, detail }) => (
        <Row key={source} label={label} detail={detail} totals={savings.bySource[source]} />
      ))}
      <Row label="All" totals={savings.total} total />
    </DataTable>
  )
}
