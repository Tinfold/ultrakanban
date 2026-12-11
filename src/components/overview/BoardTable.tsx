import { DataTable, ROW, TD_NUM, TH_RIGHT, TH_STICKY, Muted } from '@/components/overview/DataTable'
import { RelativeTime } from '@/components/common/RelativeTime'
import { BotIcon } from 'lucide-react'
import { Link } from 'wouter'
import type { BoardDiskUsage, OverviewBoard } from '@shared/domain'
import { COST_NOTE, formatBytes, formatCost, formatRelative, formatTokens } from '@/lib/format'
import { diskBytes } from '@/lib/overview'

const COUNTS = [
  ['open', 'Open'],
  ['working', 'Working'],
  ['review', 'In review'],
  ['completed', 'Completed'],
  ['events', 'Events'],
] as const

/** What a board's disk space is made of, for its cell's tooltip. */
function diskDetail({ attachments, agent }: BoardDiskUsage) {
  const lines = agent
    ? [
        `Clone: ${formatBytes(agent.repo)}`,
        `Worktrees: ${formatBytes(agent.worktrees)}`,
        `Agent state and scratch files: ${formatBytes(agent.state)}`,
      ]
    : ['Agent folder: not measured']
  lines.push(`Attachments: ${formatBytes(attachments)}`)
  if (agent) lines.push(`Measured ${formatRelative(agent.measuredAt)}`)
  return lines.join('\n')
}

export function BoardTable({ boards }: { boards: OverviewBoard[] }) {
  return (
    <DataTable
      head={
        <>
          <th scope="col" className={TH_STICKY}>
            Board
          </th>
          {COUNTS.map(([key, label]) => (
            <th key={key} scope="col" className={TH_RIGHT}>
              {label}
            </th>
          ))}
          <th scope="col" className={TH_RIGHT}>
            Tokens
          </th>
          <th scope="col" className={TH_RIGHT} title={COST_NOTE}>
            Cost (est.)
          </th>
          <th scope="col" className={TH_RIGHT}>
            Disk
          </th>
          <th scope="col" className={TH_RIGHT}>
            Last activity
          </th>
        </>
      }
    >
      {boards.map((board) => (
        <tr key={board.id} className={ROW}>
          <th scope="row" className={TH_STICKY}>
            <Link href={`/b/${board.id}`} className="inline-flex items-center gap-1.5 hover:underline">
              {board.name}
              {board.agentEnabled && (
                <BotIcon
                  className="size-3.5 text-muted-foreground"
                  aria-label={`Agent on (${board.agentName ?? 'claude'})`}
                />
              )}
            </Link>
          </th>
          {COUNTS.map(([key]) => (
            <td key={key} className={TD_NUM}>
              {board[key] || <Muted>0</Muted>}
            </td>
          ))}
          <td className={TD_NUM} title={`${board.tokens.toLocaleString()} tokens`}>
            {board.tokens ? formatTokens(board.tokens) : <Muted>0</Muted>}
          </td>
          <td className={TD_NUM} title={COST_NOTE}>
            {board.costUsd === null ? <Muted>—</Muted> : formatCost(board.costUsd)}
          </td>
          <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums" title={diskDetail(board.disk)}>
            {diskBytes(board.disk) ? formatBytes(diskBytes(board.disk)) : <Muted>0</Muted>}
          </td>
          <td className="px-3 py-2 text-right whitespace-nowrap text-muted-foreground">
            {board.lastActivityAt ? <RelativeTime iso={board.lastActivityAt} /> : '—'}
          </td>
        </tr>
      ))}
    </DataTable>
  )
}
