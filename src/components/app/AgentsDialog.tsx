import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import type { AgentServices, BoardSummary } from '@shared/domain'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import { queryKeys } from '@/hooks/queries'
import { type AgentsSwitchState, type BoardAgent, boardAgents } from '@/lib/agents-switch'
import { api } from '@/lib/api'
import { plural } from '@/lib/format'
import { cn } from '@/lib/utils'

const DOTS: Record<BoardAgent['state'], string> = {
  working: 'bg-emerald-500 animate-pulse',
  idle: 'bg-emerald-500',
  failing: 'bg-amber-500',
  down: 'bg-amber-500',
  stopping: 'bg-muted-foreground animate-pulse',
  off: 'bg-muted-foreground/40',
  paused: 'bg-muted-foreground/40',
}

function statusOf({ board, state, error }: BoardAgent) {
  switch (state) {
    case 'working':
      return `Working: ${plural(board.runningCount, 'run')} in progress${error ? `. Can’t take another ticket: ${error}` : ''}`
    case 'idle':
      return 'On, waiting for a ticket'
    case 'failing':
      return `Can’t take any ticket: ${error}`
    case 'down':
      return 'On, but not running yet'
    case 'stopping':
      return 'Stopping…'
    case 'off':
      return 'Off'
    case 'paused':
      return 'Stopped with all agents; starts again with them'
  }
}

interface AgentsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  services: AgentServices
  state: AgentsSwitchState
  boards: BoardSummary[]
  /** The board on screen, listed first. */
  currentBoardId?: string
  sending: boolean
  send: (request: () => Promise<AgentServices>) => Promise<void>
}

/**
 * The agents by board, with what each is doing: a switch for each board's (its own setting, as in the board settings),
 * and buttons that stop, start or restart all of them, saying how many that is.
 */
export function AgentsDialog({ open, ...props }: AgentsDialogProps) {
  return (
    <Dialog open={open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <Agents {...props} />
      </DialogContent>
    </Dialog>
  )
}

/** What's in the dialog, mounted anew each time it opens. */
function Agents({
  onOpenChange,
  services,
  state,
  boards,
  currentBoardId,
  sending,
  send,
}: Omit<AgentsDialogProps, 'open'>) {
  const queryClient = useQueryClient()
  // The boards stay where they were when it opened.
  const [kept] = useState(() => boardAgents(boards, services, currentBoardId).map(({ board }) => board.id))
  const agents = boardAgents(boards, services, currentBoardId, kept)
  const on = agents.filter(({ board }) => board.agentEnabled)
  const working = on.filter((agent) => agent.state === 'working')
  const { paused } = services

  const switchBoard = (id: string, agentEnabled: boolean) =>
    send(async () => {
      await api.updateBoard(id, { agentEnabled })
      void queryClient.invalidateQueries({ queryKey: queryKeys.board(id) })
      await queryClient.invalidateQueries({ queryKey: queryKeys.boards })
      return api.agentServices()
    })
  const switchAll = (request: () => Promise<AgentServices>) => {
    onOpenChange(false)
    void send(request)
  }

  let summary: string
  if (!on.length) summary = 'No board has its agent switched on.'
  else if (paused) {
    summary = `All agents are stopped. Starting them starts the ${plural(on.length, 'board')} switched on below; they claim tickets and use your Claude plan right away.`
  } else {
    summary = `On for ${plural(on.length, 'board')}, ${working.length ? `${working.length} working now` : 'none working now'}. A run that is stopped carries on where it left off once its agent is back.`
  }

  if (state.kind === 'missing') {
    summary += ' Some aren’t running now: start them here, or wait for the supervisor to try again.'
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Agents</DialogTitle>
        <DialogDescription>{summary}</DialogDescription>
      </DialogHeader>
      {state.kind === 'offline' && (
        <p className="text-xs text-amber-600 dark:text-amber-400">
          The agent supervisor hasn’t checked in for a while, so nothing starts or stops until it is back.
        </p>
      )}
      {agents.length > 0 ? (
        <ul className="-mx-2 max-h-[min(24rem,50vh)] overflow-y-auto">
          {agents.map((agent) => {
            const { board } = agent
            const label = `agent-switch-${board.id}`
            return (
              <li key={board.id} className="flex items-center gap-3 rounded-md px-2 py-2 hover:bg-muted/50">
                <span
                  className={cn('size-2 shrink-0 rounded-full', DOTS[agent.state], agent.error && 'bg-amber-500')}
                  aria-hidden
                />
                <label htmlFor={label} className="min-w-0 flex-1 cursor-pointer">
                  <span className="block truncate text-sm font-medium">
                    {board.name}
                    {board.id === currentBoardId && (
                      <span className="font-normal text-muted-foreground"> (this board)</span>
                    )}
                  </span>
                  <span
                    className={cn(
                      'block text-xs text-muted-foreground',
                      agent.error && 'text-amber-600 dark:text-amber-400',
                    )}
                  >
                    {statusOf(agent)}
                  </span>
                </label>
                <Switch
                  id={label}
                  aria-label={`Agent on ${board.name}`}
                  checked={board.agentEnabled}
                  // Not disabled meanwhile, which would drop the keyboard's focus.
                  aria-disabled={sending}
                  onCheckedChange={(checked) => {
                    if (!sending) void switchBoard(board.id, checked)
                  }}
                />
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">
          Set a board’s repository in its Board settings, and its agent can be switched on here.
        </p>
      )}
      <DialogFooter>
        {paused ? (
          <Button disabled={sending || !on.length} onClick={() => switchAll(() => api.setAgentsPaused(false))}>
            Start {plural(on.length, 'agent')}
          </Button>
        ) : (
          <>
            {state.kind === 'missing' ? (
              <Button variant="outline" disabled={sending} onClick={() => switchAll(() => api.setAgentsPaused(false))}>
                Start missing now
              </Button>
            ) : (
              <Button variant="outline" disabled={sending || !on.length} onClick={() => switchAll(api.restartAgents)}>
                Restart all
              </Button>
            )}
            <Button
              variant="destructive"
              disabled={sending || !on.length}
              onClick={() => switchAll(() => api.setAgentsPaused(true))}
            >
              {on.length > 1 ? `Stop all ${on.length} agents` : 'Stop all agents'}
            </Button>
          </>
        )}
      </DialogFooter>
    </>
  )
}
