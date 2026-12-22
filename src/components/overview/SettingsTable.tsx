import { DataTable, ROW, TD_NUM, TH_LEFT, TH_RIGHT } from '@/components/overview/DataTable'
import type { SettingReport } from '@shared/domain'
import { formatCost, formatTokens } from '@/lib/format'

const percent = (rate: number) => `${Math.round(rate * 100)}%`

/** Cost per ticket and success rate of each model and effort, on the tickets it did most of the work on. */
export function SettingsTable({ settings }: { settings: SettingReport[] }) {
  if (!settings.length) {
    return <p className="text-sm text-muted-foreground">No ticket has been finished or given up on yet.</p>
  }
  return (
    <DataTable
      flush
      head={
        <>
          <th scope="col" className={TH_LEFT}>
            Model
          </th>
          <th scope="col" className={TH_LEFT}>
            Effort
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
          <th scope="col" className={TH_RIGHT} title="Average over the tickets whose runs reported a cost, else tokens">
            Per ticket
          </th>
        </>
      }
    >
      {settings.map((setting) => (
        <tr key={`${setting.model}/${setting.effort}`} className={ROW}>
          <th scope="row" className={TH_LEFT}>
            {setting.model}
          </th>
          <td className="px-3 py-2 text-left">{setting.effort}</td>
          <td className={TD_NUM}>{setting.tickets}</td>
          <td className={TD_NUM}>{setting.finished}</td>
          <td className={TD_NUM}>{percent(setting.successRate)}</td>
          <td className={TD_NUM} title={`${formatTokens(setting.tokens)} tokens`}>
            {setting.costUsd !== null ? formatCost(setting.costUsd) : `${formatTokens(setting.tokens)} tokens`}
          </td>
        </tr>
      ))}
    </DataTable>
  )
}
