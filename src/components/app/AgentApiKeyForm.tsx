import { useQueryClient } from '@tanstack/react-query'
import { Loader2Icon } from 'lucide-react'
import { type FormEvent, useEffect, useId, useState } from 'react'
import { AGENT_API_KEY_HINT, AGENT_API_KEY_PATTERN, type AgentHost, type SetupStatus } from '@shared/domain'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { queryKeys } from '@/hooks/queries'
import { useSend } from '@/hooks/use-send'
import { api } from '@/lib/api'

const KEYS_URL = 'https://platform.claude.com/settings/keys'

/**
 * Saves, replaces or removes the agents' API key for when Claude usage runs out. The board passes it to the agent
 * supervisor, which saves it where the agents run, so it can only change while they are `online`.
 */
export function AgentApiKeyForm({ agents, online }: { agents: AgentHost; online: boolean }) {
  const queryClient = useQueryClient()
  const problemId = useId()
  const [key, setKey] = useState('')
  const [wrong, setWrong] = useState(false)
  const [editing, setEditing] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [sending, send] = useSend<SetupStatus | undefined>(queryKeys.setup)
  const change = agents.apiKeyChange
  const busy = change?.state === 'requested' || change?.state === 'applying'
  const saved = agents.apiKeySource === 'app'

  // The usage settings say whether there is a key, too.
  const finished = change?.state === 'done' ? change.requestedAt : null
  useEffect(() => {
    if (finished) void queryClient.invalidateQueries({ queryKey: queryKeys.claudeUsage })
  }, [finished, queryClient])

  const request = (ask: () => Promise<AgentHost>) =>
    send(async () => {
      const host = await ask()
      setKey('')
      setEditing(false)
      const status = queryClient.getQueryData<SetupStatus>(queryKeys.setup)
      return status && { ...status, agents: host }
    })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const typed = key.trim()
    if (!typed) return
    if (AGENT_API_KEY_PATTERN.test(typed)) void request(() => api.saveAgentApiKey(typed))
    else setWrong(true)
  }

  const cancel = () => {
    setKey('')
    setWrong(false)
    setEditing(false)
  }

  if (busy) {
    return (
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Loader2Icon className="size-3.5 shrink-0 animate-spin" />
        {change.action === 'save' ? 'Checking and saving the key where the agents run…' : 'Removing the key…'}
      </p>
    )
  }

  return (
    <div className="grid gap-2">
      {change?.state === 'failed' && (
        <p className="text-xs break-words text-destructive">
          The key wasn’t {change.action === 'save' ? 'saved' : 'removed'}: {change.message}
        </p>
      )}
      {change?.state === 'done' && change.message && !editing && (
        <p className="text-xs break-words text-amber-600 dark:text-amber-400">{change.message}</p>
      )}
      {agents.apiKey && !editing ? (
        <div className="flex gap-2">
          <Button size="sm" variant="outline" disabled={!online} onClick={() => setEditing(true)}>
            Use another key
          </Button>
          {saved && (
            <Button size="sm" variant="ghost" disabled={!online || sending} onClick={() => setRemoving(true)}>
              Remove
            </Button>
          )}
        </div>
      ) : (
        <form onSubmit={submit} className="grid gap-2">
          <p className="text-xs text-muted-foreground">
            <a
              href={KEYS_URL}
              target="_blank"
              rel="noreferrer"
              className="text-foreground underline underline-offset-2"
            >
              Create a key in the Claude Console
            </a>{' '}
            and paste it here. It is saved in a file where the agents run; the board doesn’t keep it or show it again.
          </p>
          <div className="flex gap-2">
            <Input
              type="password"
              autoComplete="off"
              placeholder="sk-ant-…"
              aria-label="Claude Console API key"
              value={key}
              disabled={!online}
              aria-invalid={wrong}
              aria-describedby={wrong ? problemId : undefined}
              onChange={(event) => {
                setKey(event.target.value)
                setWrong(false)
              }}
            />
            <Button type="submit" disabled={!online || sending || !key.trim()}>
              Save
            </Button>
            {editing && (
              <Button type="button" variant="outline" onClick={cancel}>
                Cancel
              </Button>
            )}
          </div>
          {wrong && (
            <p id={problemId} role="alert" className="text-xs text-destructive">
              {AGENT_API_KEY_HINT}
            </p>
          )}
          {!online && <p className="text-xs text-muted-foreground">Start the agents first: they save it.</p>}
        </form>
      )}
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title="Remove the API key?"
        description="It is deleted where the agents run. Without another one in their environment (AGENT_API_KEY), they wait for Claude usage to reset once it runs out."
        confirmLabel="Remove key"
        onConfirm={() => void request(api.removeAgentApiKey)}
      />
    </div>
  )
}
