import { FileTextIcon, GitCommitVerticalIcon, MessageSquareIcon, SquareKanbanIcon } from 'lucide-react'
import { useMemo } from 'react'
import type { PlanDetail, PlanRevision } from '@shared/domain'
import { proposalChanges } from '@shared/plans'
import { UserAvatar } from '@/components/common/UserAvatar'
import { formatDateTime, formatRelative } from '@/lib/format'
import { isOutdated, summaryText, type Thread } from '@/lib/plan-doc'
import { cn } from '@/lib/utils'
import { AnchorQuote, CommentComposer, PlanThreadView } from './PlanThreads'

type Entry = { at: string } & ({ kind: 'revision'; revision: PlanRevision } | { kind: 'thread'; thread: Thread })

/** A revision in the timeline: who posted it, its summary, and how its tickets changed from the one before. */
function RevisionEntry({
  revision,
  previous,
  viewing,
  onView,
}: {
  revision: PlanRevision
  previous: PlanRevision | undefined
  viewing: boolean
  onView: () => void
}) {
  const changes = previous && proposalChanges(previous.proposal, revision.proposal)
  return (
    <li className="relative flex gap-2.5 pl-0.5">
      <span className="z-10 grid size-6 shrink-0 place-items-center rounded-full bg-violet-600 text-white ring-4 ring-background">
        <GitCommitVerticalIcon className="size-3.5" />
      </span>
      <div className="grid min-w-0 flex-1 gap-0.5 pt-0.5 text-xs">
        <p>
          <span className="font-medium">{revision.author}</span> <span className="text-muted-foreground">posted</span>{' '}
          <button
            type="button"
            onClick={onView}
            className={cn('font-medium hover:underline', viewing && 'text-violet-700 dark:text-violet-300')}
          >
            revision {revision.number}
          </button>{' '}
          <time
            className="text-muted-foreground"
            dateTime={revision.createdAt}
            title={formatDateTime(revision.createdAt)}
          >
            {formatRelative(revision.createdAt)}
          </time>
        </p>
        {revision.summary && <p className="text-muted-foreground">{revision.summary}</p>}
        <p className="flex flex-wrap gap-x-2 text-[11px] text-muted-foreground tabular-nums">
          <span>{revision.proposal.tickets.length} tickets</span>
          {changes && changes.added.length > 0 && (
            <span className="text-emerald-700 dark:text-emerald-300">+{changes.added.length}</span>
          )}
          {changes && changes.removed.length > 0 && (
            <span className="text-red-700 dark:text-red-300">−{changes.removed.length}</span>
          )}
          {changes && changes.changed.length > 0 && (
            <span className="text-amber-700 dark:text-amber-300">~{changes.changed.length}</span>
          )}
        </p>
      </div>
    </li>
  )
}

/** Where a thread is, for the list of open threads: lines of the write-up, a proposed ticket, or the whole plan. */
function threadPlace(thread: Thread) {
  const { anchor, itemKey } = thread.root
  if (anchor) {
    return {
      icon: FileTextIcon,
      label:
        anchor.startLine === anchor.endLine
          ? `Line ${anchor.startLine}`
          : `Lines ${anchor.startLine}–${anchor.endLine}`,
    }
  }
  if (itemKey) return { icon: SquareKanbanIcon, label: itemKey }
  return { icon: MessageSquareIcon, label: 'Plan' }
}

/**
 * The plan's conversation: a comment box for the whole plan, its open threads to jump to, and a timeline of its
 * revisions with comments on the whole plan and those on lines of earlier revisions.
 */
export function PlanSidebar({
  plan,
  threads,
  viewing,
  canComment,
  onViewRevision,
  onJump,
}: {
  plan: PlanDetail
  threads: Thread[]
  viewing: PlanRevision | undefined
  canComment: boolean
  onViewRevision: (number: number) => void
  onJump: (thread: Thread) => void
}) {
  const open = threads.filter((thread) => !thread.root.resolved && (thread.root.anchor || thread.root.itemKey))
  const entries = useMemo(() => {
    const list: Entry[] = plan.revisions.map((revision) => ({ at: revision.createdAt, kind: 'revision', revision }))
    for (const thread of threads) {
      const general = !thread.root.anchor && !thread.root.itemKey
      const outdated = viewing && thread.root.anchor && thread.root.revision !== viewing.number
      if (general || outdated) list.push({ at: thread.root.createdAt, kind: 'thread', thread })
    }
    return list.sort((a, b) => a.at.localeCompare(b.at))
  }, [plan.revisions, threads, viewing])

  return (
    <aside className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4">
      {open.length > 0 && (
        <section className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
          <h2 className="text-xs font-semibold text-muted-foreground">Open threads</h2>
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-1">
            {open.map((thread) => {
              const { icon: Icon, label } = threadPlace(thread)
              const outdated = viewing ? isOutdated(thread, viewing.number) : false
              return (
                <li key={thread.root.id}>
                  <button
                    type="button"
                    onClick={() => onJump(thread)}
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs hover:bg-muted"
                  >
                    <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="shrink-0 font-mono text-[11px]">{label}</span>
                    <span className="min-w-0 flex-1 truncate text-muted-foreground">
                      {summaryText(thread.root.body)}
                    </span>
                    {thread.root.pending && <span className="text-[10px] text-amber-600">draft</span>}
                    {outdated && <span className="text-[10px] text-muted-foreground">outdated</span>}
                    <span className="shrink-0 text-muted-foreground tabular-nums">{thread.replies.length + 1}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      <section className="grid grid-cols-[minmax(0,1fr)] gap-3">
        <h2 className="text-xs font-semibold text-muted-foreground">Conversation</h2>
        <ol className="relative grid grid-cols-[minmax(0,1fr)] gap-3 before:absolute before:top-2 before:bottom-2 before:left-[0.8rem] before:w-px before:bg-border">
          {entries.map((entry) =>
            entry.kind === 'revision' ? (
              <RevisionEntry
                key={`r-${entry.revision.number}`}
                revision={entry.revision}
                previous={plan.revisions.find((r) => r.number === entry.revision.number - 1)}
                viewing={viewing?.number === entry.revision.number}
                onView={() => onViewRevision(entry.revision.number)}
              />
            ) : (
              <li key={entry.thread.root.id} className="relative flex gap-2.5">
                <UserAvatar name={entry.thread.root.author} size="xs" className="z-10 mt-1 ring-4 ring-background" />
                <PlanThreadView
                  plan={plan}
                  thread={entry.thread}
                  canReply={canComment}
                  className="min-w-0 flex-1"
                  context={
                    entry.thread.root.anchor && (
                      <AnchorQuote
                        anchor={entry.thread.root.anchor}
                        revision={entry.thread.root.revision}
                        note="outdated"
                      />
                    )
                  }
                />
              </li>
            ),
          )}
          {entries.length === 0 && (
            <li className="pl-9 text-xs text-muted-foreground">Nothing yet: the agent is on the first revision.</li>
          )}
        </ol>
        {canComment && (
          <CommentComposer
            plan={plan}
            target={{}}
            autoFocus={false}
            placeholder="Comment on the whole plan: what's missing, what to split or merge, what to drop…"
          />
        )}
      </section>
    </aside>
  )
}
