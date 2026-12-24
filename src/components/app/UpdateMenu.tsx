import { CheckIcon, CircleArrowUpIcon, Loader2Icon } from 'lucide-react'
import { useState } from 'react'
import type { AppUpdate } from '@shared/domain'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { queryKeys, useAppUpdate } from '@/hooks/queries'
import { useNow } from '@/hooks/use-now'
import { useSend } from '@/hooks/use-send'
import { api } from '@/lib/api'
import { isUpToDate } from '@/lib/app-update'
import { formatRelative, plural } from '@/lib/format'
import { cn } from '@/lib/utils'

/** The updater checks in every 30 seconds; after this long without it, nothing would act on a request soon. */
const UPDATER_OFFLINE_MS = 3 * 60_000

const loadedAt = new Date().toISOString()

function UpdateStatus({ update }: { update: AppUpdate }) {
  switch (update.state) {
    case 'requested':
      return <p className="text-xs text-muted-foreground">Waiting for the updater to start the update…</p>
    case 'running':
      return (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2Icon className="size-3.5 shrink-0 animate-spin" />
          Updating. The board restarts and is unreachable for a minute or so.
        </p>
      )
    case 'done':
      return (
        <p className="text-xs text-muted-foreground">
          {update.message ?? 'Updated'} {update.finishedAt && formatRelative(update.finishedAt)}.
        </p>
      )
    case 'failed':
      return (
        <p className="text-xs break-words text-destructive">
          The last update failed{update.finishedAt && ` ${formatRelative(update.finishedAt)}`}: {update.message}
        </p>
      )
    default:
      return null
  }
}

/**
 * Updates and restarts ultrakanban: the updater (the agent supervisor on a Linux host, or the updater container on
 * Windows and macOS) moves the checkout to origin's default branch and rebuilds the board. Shown once an updater has
 * checked in, since nothing else would act on the request.
 */
export function UpdateMenu() {
  const { data: update } = useAppUpdate()
  const now = useNow()
  const [confirming, setConfirming] = useState(false)
  const [sending, send] = useSend<AppUpdate>(queryKeys.appUpdate)
  if (!update?.updaterSeenAt) return null

  const busy = update.state === 'requested' || update.state === 'running'
  const offline = now - Date.parse(update.updaterSeenAt) > UPDATER_OFFLINE_MS
  const behind = update.behind ?? 0
  const ahead = update.ahead ?? 0
  // The board runs an older build than the checkout, e.g. its container wasn't recreated after a rebuild.
  const stale = !!update.runningCommit && !!update.commit && update.runningCommit !== update.commit
  const upToDate = !offline && isUpToDate(update)
  // Finished since this page loaded, so it runs the old build until reloaded.
  const reload = update.state === 'done' && !!update.finishedAt && update.finishedAt > loadedAt

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-sm" className="relative" aria-label="Update ultrakanban">
          {busy ? <Loader2Icon className="animate-spin" /> : <CircleArrowUpIcon />}
          {!busy && (behind > 0 || reload || stale || update.state === 'failed') && (
            <span
              className={cn(
                'absolute top-1 right-1 size-2 rounded-full',
                update.state === 'failed' ? 'bg-destructive' : 'bg-primary',
              )}
            />
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="grid w-80 gap-3">
        <div className="grid gap-1">
          <p className="text-sm font-medium">Update ultrakanban</p>
          {update.version && <p className="truncate font-mono text-xs text-muted-foreground">{update.version}</p>}
          {update.behind !== null && !upToDate && (
            <p className="text-xs text-muted-foreground">
              {behind > 0 ? `${plural(behind, 'new commit')} to update to.` : 'No new commits.'}
              {ahead > 0 &&
                ` The checkout has ${plural(ahead, 'commit')} of its own, which the update keeps on a backup branch.`}
            </p>
          )}
          {upToDate && (
            <p className="text-xs text-muted-foreground">
              New commits are looked for every 15 minutes. Rebuild anyway looks right away, then rebuilds and restarts
              the board.
            </p>
          )}
          {stale && !reload && (
            <p className="text-xs text-muted-foreground">
              The board runs an older build ({update.runningCommit!.slice(0, 7)}) than the checkout. Update & restart
              rebuilds it.
            </p>
          )}
        </div>
        <UpdateStatus update={update} />
        {offline && (
          <p className="text-xs text-muted-foreground">
            The updater last checked in {formatRelative(update.updaterSeenAt)}; an update starts once it is back.
          </p>
        )}
        <div className="flex justify-end gap-2">
          {reload && (
            <Button size="sm" variant="outline" onClick={() => window.location.reload()}>
              Reload
            </Button>
          )}
          {update.state === 'requested' ? (
            <Button size="sm" variant="outline" disabled={sending} onClick={() => send(api.cancelAppUpdate)}>
              Cancel update
            </Button>
          ) : upToDate ? (
            <>
              <Button size="sm" variant="ghost" disabled={sending} onClick={() => setConfirming(true)}>
                Rebuild anyway
              </Button>
              <Button size="sm" variant="secondary" disabled>
                <CheckIcon />
                Up to date
              </Button>
            </>
          ) : (
            <Button size="sm" disabled={busy || sending} onClick={() => setConfirming(true)}>
              Update & restart
            </Button>
          )}
        </div>
      </PopoverContent>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Update and restart ultrakanban?"
        description={`This moves the checkout to the latest version of its default branch, rebuilds the board and restarts it. Its local changes go into a git stash and commits of its own onto a backup branch, so nothing is lost. The board is unreachable for a minute or so meanwhile. Agent runs carry on; agents in a container restart and pick up their runs again.`}
        confirmLabel="Update & restart"
        onConfirm={() => send(() => api.requestAppUpdate())}
      />
    </Popover>
  )
}
