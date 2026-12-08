import { CheckIcon, ChevronRightIcon, PencilIcon, ReplyIcon, Trash2Icon, UndoIcon } from 'lucide-react'
import { type FormEvent, type ReactNode, useState } from 'react'
import type { PlanAnchor, PlanComment, PlanDetail } from '@shared/domain'
import { Markdown } from '@/components/common/Markdown'
import { UserAvatar } from '@/components/common/UserAvatar'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { Textarea } from '@/components/ui/textarea'
import { useActor } from '@/hooks/use-actor'
import { api } from '@/lib/api'
import { formatDateTime, formatRelative } from '@/lib/format'
import { summaryText, type Thread } from '@/lib/plan-doc'
import { cn } from '@/lib/utils'
import { isPlanAgent, usePlanMutation } from './plan-utils'

/** Where a new comment goes: on lines of the document, on a proposed ticket or epic, in reply, or on the whole plan. */
export type CommentTarget =
  | { anchor: PlanAnchor; itemKey?: undefined; parent?: undefined }
  | { itemKey: string; anchor?: undefined; parent?: undefined }
  | { parent: string; anchor?: undefined; itemKey?: undefined }
  | { anchor?: undefined; itemKey?: undefined; parent?: undefined }

/**
 * A new comment, kept as a draft only its author sees until they send their feedback, as in a review on GitHub. The
 * plan's agent gets every draft sent at once, so it revises the plan once for all of them.
 */
export function CommentComposer({
  plan,
  target,
  onDone,
  autoFocus = true,
  placeholder,
  initialBody = '',
  className,
}: {
  plan: Pick<PlanDetail, 'id' | 'boardId' | 'revision'>
  target: CommentTarget
  onDone?: () => void
  autoFocus?: boolean
  placeholder?: string
  initialBody?: string
  className?: string
}) {
  const mutate = usePlanMutation()
  const [body, setBody] = useState(initialBody)
  const [sending, setSending] = useState(false)

  const submit = async (event?: FormEvent) => {
    event?.preventDefault()
    if (!body.trim() || sending) return
    setSending(true)
    const comment = await mutate(plan, () =>
      api.commentOnPlan(plan.id, {
        body: body.trim(),
        pending: true,
        ...(target.parent ? { parent: target.parent } : { revision: plan.revision || undefined }),
        ...(target.anchor && { anchor: target.anchor }),
        ...(target.itemKey && { itemKey: target.itemKey }),
      }),
    )
    setSending(false)
    if (!comment) return
    setBody('')
    onDone?.()
  }

  return (
    <form onSubmit={submit} className={cn('grid gap-2', className)}>
      <Textarea
        value={body}
        autoFocus={autoFocus}
        aria-label="Comment"
        placeholder={placeholder ?? 'Leave a comment (markdown)'}
        className="min-h-20 bg-background font-sans text-sm"
        onChange={(event) => setBody(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault()
            void submit()
          }
          if (event.key === 'Escape' && onDone) {
            event.stopPropagation()
            onDone()
          }
        }}
      />
      <div className="flex items-center justify-end gap-2">
        <span className="mr-auto hidden text-[11px] text-muted-foreground sm:inline">
          A draft until you send your feedback · <Kbd>⌘</Kbd> <Kbd>↵</Kbd>
        </span>
        {onDone && (
          <Button type="button" variant="ghost" size="sm" onClick={onDone}>
            Cancel
          </Button>
        )}
        <Button type="submit" size="sm" disabled={!body.trim() || sending}>
          Add comment
        </Button>
      </div>
    </form>
  )
}

/** One comment of a thread: who, when, its markdown; the author's own draft can be edited or deleted. */
function CommentRow({ plan, comment, agent }: { plan: PlanDetail; comment: PlanComment; agent: boolean }) {
  const mutate = usePlanMutation()
  const [actor] = useActor()
  const [editing, setEditing] = useState(false)
  const [body, setBody] = useState(comment.body)
  const own = comment.author === actor

  const save = async () => {
    if (!body.trim()) return
    const saved = await mutate(plan, () => api.updatePlanComment(plan.id, comment.id, { body: body.trim() }))
    if (saved) setEditing(false)
  }

  return (
    <div className="flex gap-2.5 px-3 py-2.5">
      <UserAvatar name={comment.author} size="xs" className="mt-0.5 shrink-0" />
      <div className="grid min-w-0 flex-1 gap-1">
        <div className="flex flex-wrap items-center gap-x-1.5 text-xs">
          <span className="font-medium">{comment.author}</span>
          {agent && (
            <span className="rounded-sm bg-violet-500/10 px-1 text-[10px] font-medium text-violet-700 dark:text-violet-300">
              agent
            </span>
          )}
          <time
            className="text-muted-foreground"
            dateTime={comment.createdAt}
            title={formatDateTime(comment.createdAt)}
          >
            {formatRelative(comment.createdAt)}
          </time>
          {comment.pending && (
            <span
              className="rounded-sm border border-amber-500/40 bg-amber-500/10 px-1 text-[10px] font-medium text-amber-700 dark:text-amber-300"
              title="Only you see it until you send your feedback"
            >
              Draft
            </span>
          )}
          {own && comment.pending && !editing && (
            <span className="ml-auto flex">
              <Button variant="ghost" size="icon-xs" aria-label="Edit draft" onClick={() => setEditing(true)}>
                <PencilIcon />
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Delete draft"
                onClick={() => mutate(plan, () => api.deletePlanComment(plan.id, comment.id))}
              >
                <Trash2Icon />
              </Button>
            </span>
          )}
        </div>
        {editing ? (
          <div className="grid gap-2">
            <Textarea
              autoFocus
              value={body}
              onChange={(event) => setBody(event.target.value)}
              className="min-h-16 bg-background font-sans text-sm"
              onKeyDown={(event) => {
                if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) void save()
                if (event.key === 'Escape') {
                  event.stopPropagation()
                  setEditing(false)
                }
              }}
            />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>
                Cancel
              </Button>
              <Button size="sm" onClick={save} disabled={!body.trim()}>
                Save
              </Button>
            </div>
          </div>
        ) : (
          <Markdown className="text-[13px]">{comment.body}</Markdown>
        )}
      </div>
    </div>
  )
}

/**
 * A comment thread on a plan: its comments, a reply box, and Resolve. A resolved thread folds to one line. `context`
 * goes above the comments, e.g. the text an outdated thread quoted.
 */
export function PlanThreadView({
  plan,
  thread,
  context,
  canReply,
  className,
  id,
}: {
  plan: PlanDetail
  thread: Thread
  context?: ReactNode
  canReply: boolean
  className?: string
  id?: string
}) {
  const mutate = usePlanMutation()
  const [replying, setReplying] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const { root, replies } = thread
  const resolved = root.resolved

  if (resolved && !expanded) {
    return (
      <button
        id={id}
        type="button"
        onClick={() => setExpanded(true)}
        className={cn(
          'flex w-full scroll-mt-24 items-center gap-1.5 rounded-lg border border-dashed px-3 py-1.5 text-left text-xs text-muted-foreground hover:text-foreground',
          className,
        )}
      >
        <ChevronRightIcon className="size-3.5 shrink-0" />
        <CheckIcon className="size-3.5 shrink-0 text-emerald-600" />
        <span className="truncate">
          Resolved{root.resolvedBy && ` by ${root.resolvedBy}`} · {root.author}: {summaryText(root.body)}
        </span>
        <span className="ml-auto shrink-0 tabular-nums">{replies.length + 1}</span>
      </button>
    )
  }

  return (
    <div
      id={id}
      className={cn(
        'scroll-mt-24 overflow-hidden rounded-lg border bg-card text-card-foreground shadow-xs',
        root.pending && 'border-amber-500/40',
        className,
      )}
    >
      {context}
      <div className="divide-y">
        {[root, ...replies].map((comment) => (
          <CommentRow key={comment.id} plan={plan} comment={comment} agent={isPlanAgent(plan, comment.author)} />
        ))}
      </div>
      {replying ? (
        <CommentComposer
          plan={plan}
          target={{ parent: root.id }}
          placeholder="Reply"
          onDone={() => setReplying(false)}
          className="border-t bg-muted/30 p-2"
        />
      ) : (
        (canReply || !root.pending) && (
          <div className="flex items-center gap-1 border-t bg-muted/30 px-2 py-1">
            {canReply && !root.pending && (
              <Button variant="ghost" size="xs" onClick={() => setReplying(true)}>
                <ReplyIcon />
                Reply
              </Button>
            )}
            {!root.pending && (
              <Button
                variant="ghost"
                size="xs"
                className="ml-auto"
                onClick={async () => {
                  await mutate(plan, () => api.updatePlanComment(plan.id, root.id, { resolved: !resolved }))
                  setExpanded(false)
                }}
              >
                {resolved ? <UndoIcon /> : <CheckIcon />}
                {resolved ? 'Reopen' : 'Resolve'}
              </Button>
            )}
          </div>
        )
      )}
    </div>
  )
}

/** The text an anchored thread is about, for where its lines can't be shown: it is outdated, or listed elsewhere. */
export function AnchorQuote({
  anchor,
  revision,
  note,
}: {
  anchor: PlanAnchor
  revision: number | null
  note?: string
}) {
  const lines =
    anchor.startLine === anchor.endLine ? `Line ${anchor.startLine}` : `Lines ${anchor.startLine}–${anchor.endLine}`
  return (
    <div className="grid gap-1 border-b bg-muted/40 px-3 py-2">
      <span className="text-[11px] text-muted-foreground">
        {lines}
        {revision !== null && ` of revision ${revision}`}
        {note && ` · ${note}`}
      </span>
      {anchor.quote && (
        <blockquote className="line-clamp-4 border-l-2 border-violet-500/50 pl-2 text-xs whitespace-pre-wrap text-muted-foreground">
          {anchor.quote}
        </blockquote>
      )}
    </div>
  )
}
