import { BotIcon, Loader2Icon, TriangleAlertIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { queryKeys, useAgentServices, useBoards } from '@/hooks/queries'
import { useNow } from '@/hooks/use-now'
import { useSend } from '@/hooks/use-send'
import { agentsSwitchState } from '@/lib/agents-switch'
import type { AgentServices } from '@shared/domain'
import { formatRelative, plural } from '@/lib/format'
import { AgentsDialog } from './AgentsDialog'

const boards = (count: number) => plural(count, 'board')
const list = (names: string[]) =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`

/**
 * Every board's agents at once: green while each board whose agent is on has its loop running and claiming tickets, a
 * warning otherwise. It opens the list of them, to start or stop one board's or all of them (see AgentsDialog). The agent
 * supervisor does it on the host, so this shows once it has reported.
 */
export function AgentsSwitch({ boardId }: { boardId?: string }) {
  const { data: services, dataUpdatedAt } = useAgentServices()
  const { data: boardList } = useBoards()
  const now = useNow()
  const [open, setOpen] = useState(false)
  const [sending, send] = useSend<AgentServices>(queryKeys.agentServices)
  if (!services?.reportedAt) return null

  // The server's time now: it stamped the report, and its clock can be off from this browser's (see the Setup page).
  const serverNow = Math.max(now, dataUpdatedAt) + Date.parse(services.serverTime) - dataUpdatedAt
  const state = agentsSwitchState(services, serverNow, (id) => boardList?.find((board) => board.id === id)?.name)
  const up = state.kind === 'up'

  let status: string
  switch (state.kind) {
    case 'offline':
      status = `The agent supervisor last reported ${formatRelative(services.reportedAt)}, so nothing starts or stops the agents. Start it with: systemctl --user start ultrakanban-agent`
      break
    case 'switching':
      status = state.paused ? 'Stopping the agents…' : state.restart ? 'Restarting the agents…' : 'Starting the agents…'
      break
    case 'paused':
      status = 'Agents are switched off. Click to see which, and to start them.'
      break
    case 'missing':
      status = `Agents aren’t running on ${list(state.boards)}. The supervisor starts them again after a wait; click to start them now.`
      break
    case 'failing':
      status = `Agents are running, but can’t take any ticket: ${state.boards
        .map(({ name, message }) => `on ${name}, ${message}`)
        .join('; ')}. Click to stop or restart them.`
      break
    case 'up':
      status = !state.boards
        ? 'Agents are on, but no board has its agent switched on. Click to switch them off.'
        : `Agents are running on ${boards(state.boards)}. Click to see which, and to stop them.`
  }

  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Agents"
            disabled={state.kind === 'switching' || sending}
            onClick={() => (state.kind === 'offline' ? toast.error(status) : setOpen(true))}
          >
            {state.kind === 'switching' ? (
              <Loader2Icon className="animate-spin" />
            ) : up ? (
              <BotIcon className="text-emerald-600 dark:text-emerald-400" />
            ) : state.kind === 'failing' ? (
              <TriangleAlertIcon className="text-amber-600 dark:text-amber-400" />
            ) : (
              <TriangleAlertIcon className="text-destructive" />
            )}
          </Button>
        </TooltipTrigger>
        <TooltipContent className="max-w-72">{status}</TooltipContent>
      </Tooltip>
      <AgentsDialog
        open={open}
        onOpenChange={setOpen}
        services={services}
        state={state}
        boards={boardList ?? []}
        currentBoardId={boardId}
        sending={sending}
        send={send}
      />
    </>
  )
}
