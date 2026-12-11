import { useQueryClient } from '@tanstack/react-query'
import { CircleAlertIcon, CircleCheckIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { queryKeys, useLocalRepositoryCheck } from '@/hooks/queries'
import { api } from '@/lib/api'

/** An absolute path, or one in the home directory, as the board takes for a local repository. */
const LOCAL_PATH = /^(\/|~\/)\S/

/**
 * Whether the agent can use the git repository at a board's local repository path, checked as it is typed: a green
 * check when there is one (one without commits yet gets an empty first commit when the settings are saved), else
 * what is wrong in red, with a button that creates a repository where there is none.
 */
export function LocalRepositoryStatus({ path }: { path: string }) {
  const trimmed = path.trim()
  const [checked, setChecked] = useState(trimmed)
  useEffect(() => {
    const timer = setTimeout(() => setChecked(trimmed), 300)
    return () => clearTimeout(timer)
  }, [trimmed])
  const valid = LOCAL_PATH.test(checked)
  const { data } = useLocalRepositoryCheck(checked, valid)
  const queryClient = useQueryClient()
  const [creating, setCreating] = useState(false)
  if (!valid || !data) return null

  if (data.state === 'ready' || data.state === 'empty') {
    return (
      <p
        className="flex items-center gap-1.5 text-xs text-muted-foreground"
        title={
          data.state === 'empty'
            ? 'No commits yet: saving gives it an empty first commit, for the agent to start from'
            : undefined
        }
      >
        <CircleCheckIcon className="size-3.5 text-emerald-600 dark:text-emerald-400" />
        Git repository found
        {data.branch && (
          <>
            {' '}
            on <code className="text-xs">{data.branch}</code>
          </>
        )}
      </p>
    )
  }

  const create = async () => {
    setCreating(true)
    try {
      const created = await api.createLocalRepository(data.path)
      queryClient.setQueryData(queryKeys.localRepository(data.path), created)
      toast.success(`Created a git repository at ${created.resolvedPath}`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't create the repository")
    } finally {
      setCreating(false)
    }
  }

  return (
    <p className="flex items-start gap-1.5 text-xs text-red-600 dark:text-red-400">
      <CircleAlertIcon className="mt-px size-3.5 shrink-0" />
      <span>
        {data.problem}
        {data.creatable && (
          <>
            {' '}
            <Button
              type="button"
              variant="link"
              size="xs"
              className="h-auto p-0 text-xs text-red-600 underline underline-offset-2 dark:text-red-400"
              disabled={creating}
              title="Make a git repository here, with an empty first commit for the agent to start from"
              onClick={() => void create()}
            >
              {creating ? 'Creating…' : 'Create one'}
            </Button>
          </>
        )}
      </span>
    </p>
  )
}
