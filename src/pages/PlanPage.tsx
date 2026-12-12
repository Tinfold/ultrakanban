import {
  ArchiveRestoreIcon,
  ArchiveXIcon,
  ArrowLeftIcon,
  CircleAlertIcon,
  ClipboardCheckIcon,
  ClipboardCopyIcon,
  ClipboardListIcon,
  CpuIcon,
  EllipsisIcon,
  FileTextIcon,
  GaugeIcon,
  GitCompareIcon,
  HelpCircleIcon,
  PencilIcon,
  PowerOffIcon,
  RotateCwIcon,
  SendIcon,
  SquareIcon,
  SquareKanbanIcon,
  Trash2Icon,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Link, useLocation, useSearchParams } from 'wouter'
import {
  AGENT_DEFAULTS,
  PLAN_DEFAULT_EFFORT,
  PLAN_GRANULARITIES,
  PLAN_GRANULARITY_LABELS,
  PLAN_MAX_ATTEMPTS,
  type PlanDetail,
  type PlanRevision,
} from '@shared/domain'
import { planUrl } from '@shared/plans'
import { AppHeader } from '@/components/app/AppHeader'
import { useBoardContext } from '@/components/board/board-context'
import { BoardProvider } from '@/components/board/BoardProvider'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { Markdown } from '@/components/common/Markdown'
import { ColorDot } from '@/components/common/TagChip'
import { ApprovePlanDialog } from '@/components/plan/ApprovePlanDialog'
import { PlanRunLine } from '@/components/plan/PlanCard'
import { PlanChanges } from '@/components/plan/PlanChanges'
import { PlanDocument } from '@/components/plan/PlanDocument'
import { PlanProposalView } from '@/components/plan/PlanProposalView'
import { PlanSidebar } from '@/components/plan/PlanSidebar'
import { CommentComposer } from '@/components/plan/PlanThreads'
import { PlanStatusBadge } from '@/components/plan/PlanStatusBadge'
import {
  isOpenPlan,
  planRef,
  planTicketElementId,
  threadElementId,
  usePlanMutation,
  waitsForAgent,
} from '@/components/plan/plan-utils'
import { ColumnPicker, EffortPicker, ModelPicker } from '@/components/ticket/pickers'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Textarea } from '@/components/ui/textarea'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useBoard, usePlan } from '@/hooks/queries'
import { useActor } from '@/hooks/use-actor'
import { api, ApiError, errorMessage } from '@/lib/api'
import { copyText } from '@/lib/clipboard'
import { formatDateTime, formatModel, formatRelative, formatUsage } from '@/lib/format'
import { isOutdated, type Thread, threadsOf } from '@/lib/plan-doc'
import { cn } from '@/lib/utils'

type Tab = 'document' | 'tickets' | 'changes'
const TABS: Array<{ tab: Tab; label: string; icon: typeof FileTextIcon }> = [
  { tab: 'document', label: 'Write-up', icon: FileTextIcon },
  { tab: 'tickets', label: 'Tickets', icon: SquareKanbanIcon },
  { tab: 'changes', label: 'Changes', icon: GitCompareIcon },
]

/** A prompt that has Claude draft the plan, for a board whose agent is off. */
const promptFor = (plan: PlanDetail) =>
  `Use the ultrakanban skill to draft plan ${planRef(plan)} ("${plan.title}"), id ${plan.id}, on the board at ` +
  `${location.origin}/b/${plan.boardId}: claim it, read its goal and any feedback, explore the repository, and post ` +
  'a revision with a write-up and a proposal of epics, tags and tickets, as the skill’s plan section describes.'

/** A plan's page, where it is reviewed with its agent until someone approves it. */
export function PlanPage({ boardId, planId, tab }: { boardId: string; planId: string; tab?: string }) {
  const { data: board, error: boardError } = useBoard(boardId)
  const { data: plan, error, isPending } = usePlan(planId)

  useEffect(() => {
    if (plan) document.title = `${plan.title} · Plan ${planRef(plan)} · ultrakanban`
  }, [plan])

  if (isPending || (!board && !boardError)) return <AppHeader boardId={boardId} />
  if (!plan || !board) {
    const notFound = error instanceof ApiError && error.status === 404
    return (
      <>
        <AppHeader boardId={boardId} />
        <div className="grid flex-1 place-content-center justify-items-center gap-3 p-6 text-center">
          <h1 className="text-lg font-semibold">{notFound ? 'Plan not found' : 'Couldn’t load the plan'}</h1>
          <p className="text-sm text-muted-foreground">
            {notFound ? 'It may have been deleted.' : errorMessage(error ?? boardError)}
          </p>
          <Button asChild variant="outline">
            <Link href={`/b/${boardId}`}>Go to the board</Link>
          </Button>
        </div>
      </>
    )
  }
  return (
    <BoardProvider detail={board}>
      <AppHeader boardId={boardId} />
      <PlanView plan={plan} tab={(TABS.some((t) => t.tab === tab) ? tab : 'document') as Tab} />
    </BoardProvider>
  )
}

/** Sends the actor's drafts, with an optional comment on the whole, to the agent for its next revision. */
function SendFeedbackButton({ plan, drafts }: { plan: PlanDetail; drafts: number }) {
  const mutate = usePlanMutation()
  const [open, setOpen] = useState(false)
  const [body, setBody] = useState('')
  const [sending, setSending] = useState(false)
  const send = async () => {
    setSending(true)
    const sent = await mutate(plan, () => api.sendPlanFeedback(plan.id, body.trim() || undefined))
    setSending(false)
    if (!sent) return
    setOpen(false)
    setBody('')
    toast.success(
      waitsForAgent(plan)
        ? 'Feedback sent: the agent takes it up in its next revision'
        : 'Feedback sent: the agent is revising the plan',
    )
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant={drafts ? 'default' : 'outline'} size="sm">
          <SendIcon />
          Send feedback
          {drafts > 0 && (
            <span className="rounded-full bg-primary-foreground/20 px-1.5 text-[11px] tabular-nums">{drafts}</span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="grid w-96 gap-2">
        <p className="text-sm font-medium">Send your feedback to the agent</p>
        <p className="text-xs text-muted-foreground">
          {drafts
            ? `Your ${drafts} draft comment${drafts === 1 ? '' : 's'} go${drafts === 1 ? 'es' : ''} with it.`
            : 'You have no draft comments: say what to change here.'}{' '}
          The agent answers them in a new revision.
        </p>
        <Textarea
          autoFocus
          value={body}
          onChange={(event) => setBody(event.target.value)}
          placeholder="Anything about the plan as a whole (optional)"
          className="min-h-20 font-sans text-sm"
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) void send()
          }}
        />
        <div className="flex justify-end">
          <Button size="sm" onClick={send} disabled={sending || (!drafts && !body.trim())}>
            <SendIcon />
            Send feedback
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** Where the plan is: what the agent is doing, what waits for you, or how it ended. */
function StatusBanner({ plan }: { plan: PlanDetail }) {
  const { detail } = useBoardContext()
  const mutate = usePlanMutation()
  const stuck = plan.failures >= PLAN_MAX_ATTEMPTS
  const agentOff = !detail.board.agentEnabled && waitsForAgent(plan) && !plan.run

  if (plan.status === 'applied') {
    const progress = plan.progress
    return (
      <div className="grid gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/5 px-4 py-3 text-sm">
        <p className="flex flex-wrap items-center gap-x-1.5">
          <ClipboardCheckIcon className="size-4 text-emerald-600" />
          <span>
            Approved by <span className="font-medium">{plan.approvedBy}</span>
          </span>
          {plan.approvedAt && (
            <time dateTime={plan.approvedAt} title={formatDateTime(plan.approvedAt)} className="text-muted-foreground">
              {formatRelative(plan.approvedAt)}
            </time>
          )}
          <span className="text-muted-foreground">· created {plan.tickets.length} tickets</span>
          <Link href={`/b/${plan.boardId}`} className="ml-auto text-xs hover:underline">
            Go to the board
          </Link>
        </p>
        {progress && progress.total > 0 && (
          <div className="flex items-center gap-2">
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-emerald-500 transition-[width]"
                style={{ width: `${(progress.done / progress.total) * 100}%` }}
              />
            </div>
            <span className="text-xs text-muted-foreground tabular-nums">
              {progress.done} of {progress.total} done
            </span>
          </div>
        )}
      </div>
    )
  }
  if (plan.status === 'discarded') {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/50 px-4 py-3 text-sm text-muted-foreground">
        <ArchiveXIcon className="size-4" />
        Discarded: nothing more happens on it.
        <Button
          variant="outline"
          size="sm"
          className="ml-auto"
          onClick={() => mutate(plan, () => api.reopenPlan(plan.id))}
        >
          <ArchiveRestoreIcon />
          Reopen
        </Button>
      </div>
    )
  }
  if (plan.failures > 0 && !plan.run) {
    return (
      <div className="flex flex-wrap items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/5 px-4 py-3 text-sm">
        <CircleAlertIcon className="mt-0.5 size-4 shrink-0 text-red-600" />
        <div className="grid min-w-0 flex-1 gap-0.5">
          <p className="font-medium">
            {stuck
              ? 'The agent stopped working on this plan, so it waits for you'
              : 'The agent’s last run failed; it tries again in a few minutes'}
          </p>
          {plan.lastError && <p className="text-xs break-words text-muted-foreground">{plan.lastError}</p>}
        </div>
        <Button variant="outline" size="sm" onClick={() => mutate(plan, () => api.retryPlan(plan.id))}>
          <RotateCwIcon />
          Retry now
        </Button>
      </div>
    )
  }
  if (agentOff) {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/5 px-4 py-3 text-sm">
        <PowerOffIcon className="size-4 text-amber-600" />
        <span className="min-w-0 flex-1">
          The board’s agent is off, so nobody is drafting this. Turn it on in the board’s settings, or have Claude draft
          it:
        </span>
        <Button
          variant="outline"
          size="sm"
          onClick={async () => {
            await copyText(promptFor(plan))
            toast.success('Prompt copied: paste it into Claude Code in the repository')
          }}
        >
          <ClipboardCopyIcon />
          Copy prompt
        </Button>
      </div>
    )
  }
  if (waitsForAgent(plan)) {
    const feedback = plan.feedback.length
    return (
      <div className="grid gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/5 px-4 py-3 text-sm">
        <p className="flex flex-wrap items-center gap-x-2">
          <span className="font-medium">
            {plan.status === 'drafting' && !plan.revision
              ? 'The agent is drafting the plan'
              : `The agent is revising the plan${feedback ? ` with ${feedback} comment${feedback === 1 ? '' : 's'} of feedback` : ''}`}
          </span>
          {!plan.run && <span className="text-xs text-muted-foreground">Waiting for it to pick it up…</span>}
          {plan.run && (
            <Button
              variant="ghost"
              size="xs"
              className="ml-auto"
              disabled={!!plan.run.stopRequested}
              onClick={() => mutate(plan, () => api.stopPlanRun(plan.id))}
            >
              <SquareIcon />
              Stop
            </Button>
          )}
        </p>
        {plan.run && <PlanRunLine run={plan.run} />}
        <p className="text-xs text-muted-foreground">
          Nothing goes on the board until you approve. You can keep commenting meanwhile: comments sent now go to the
          revision after this one.
        </p>
      </div>
    )
  }
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/5 px-4 py-3 text-sm">
      <span className="min-w-0 flex-1">
        <span className="font-medium">Ready for your review.</span>{' '}
        <span className="text-muted-foreground">
          Comment on any line or ticket, then send your feedback for a new revision; or approve it to create its
          tickets.
        </span>
      </span>
    </div>
  )
}

/** The plan's goal and settings; the goal can be edited, and the plan sent back to its agent for it. */
function GoalCard({ plan }: { plan: PlanDetail }) {
  const { detail, columnsById } = useBoardContext()
  const mutate = usePlanMutation()
  const [editing, setEditing] = useState(false)
  const [goal, setGoal] = useState(plan.goal)
  const [title, setTitle] = useState(plan.title)
  const editable = isOpenPlan(plan)
  const column = columnsById.get(plan.targetColumnId ?? detail.columns[0]?.id ?? '')

  const save = async (revise: boolean) => {
    const saved = await mutate(plan, () => api.updatePlan(plan.id, { title: title.trim() || plan.title, goal }))
    if (!saved) return
    setEditing(false)
    if (revise && plan.revision > 0) {
      await mutate(plan, () =>
        api.sendPlanFeedback(plan.id, 'I changed the goal of this plan: revise the plan for the new goal.'),
      )
    }
  }

  return (
    <section className="grid gap-2 rounded-lg border border-violet-500/30 bg-violet-500/[0.03] px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-muted-foreground">
        <span className="font-semibold text-foreground">Goal</span>
        {editable ? (
          <>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="xs" title="How finely to split the work">
                  {PLAN_GRANULARITY_LABELS[plan.granularity].label}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuRadioGroup
                  value={plan.granularity}
                  onValueChange={(granularity) =>
                    mutate(plan, () =>
                      api.updatePlan(plan.id, { granularity: granularity as PlanDetail['granularity'] }),
                    )
                  }
                >
                  {PLAN_GRANULARITIES.map((value) => (
                    <DropdownMenuRadioItem key={value} value={value}>
                      <div className="grid">
                        <span>{PLAN_GRANULARITY_LABELS[value].label}</span>
                        <span className="text-xs text-muted-foreground">{PLAN_GRANULARITY_LABELS[value].hint}</span>
                      </div>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <span>· tickets go to</span>
            <ColumnPicker
              value={column?.id ?? ''}
              onChange={(targetColumn) => mutate(plan, () => api.updatePlan(plan.id, { targetColumn }))}
            >
              <Button variant="ghost" size="xs">
                {column && <ColorDot color={column.color} />}
                {column?.name}
              </Button>
            </ColumnPicker>
            <span>· planned with</span>
            <ModelPicker
              value={plan.agentModel}
              onChange={(agentModel) => mutate(plan, () => api.updatePlan(plan.id, { agentModel }))}
            >
              <Button variant="ghost" size="xs">
                <CpuIcon />
                {formatModel(plan.agentModel ?? detail.board.agentModel ?? AGENT_DEFAULTS.model)}
              </Button>
            </ModelPicker>
            <EffortPicker
              value={plan.agentEffort}
              onChange={(agentEffort) => mutate(plan, () => api.updatePlan(plan.id, { agentEffort }))}
            >
              <Button variant="ghost" size="xs">
                <GaugeIcon />
                {plan.agentEffort ?? PLAN_DEFAULT_EFFORT}
              </Button>
            </EffortPicker>
            {!editing && (
              <Button variant="ghost" size="xs" className="ml-auto" onClick={() => setEditing(true)}>
                <PencilIcon />
                Edit
              </Button>
            )}
          </>
        ) : (
          <span>
            · {PLAN_GRANULARITY_LABELS[plan.granularity].label} · tickets went to {column?.name ?? 'the board'}
          </span>
        )}
        {plan.usage.runs > 0 && (
          <span className={cn('tabular-nums', (!editable || editing) && 'ml-auto')} title="What drafting it has used">
            {formatUsage(plan.usage)}
          </span>
        )}
      </div>
      {editing ? (
        <div className="grid gap-2">
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            aria-label="Title"
            className="rounded-md border bg-background px-2 py-1 text-sm font-medium"
          />
          <Textarea
            autoFocus
            value={goal}
            onChange={(event) => setGoal(event.target.value)}
            className="min-h-32 bg-background font-sans text-sm"
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>
              Cancel
            </Button>
            {plan.revision > 0 && (
              <Button variant="outline" size="sm" onClick={() => save(true)}>
                Save and revise the plan
              </Button>
            )}
            <Button size="sm" onClick={() => save(false)}>
              Save
            </Button>
          </div>
        </div>
      ) : plan.goal.trim() ? (
        <Markdown className="max-h-60 overflow-y-auto text-[13px]">{plan.goal}</Markdown>
      ) : (
        <p className="text-xs text-muted-foreground italic">No more than the title.</p>
      )}
    </section>
  )
}

/** The questions the agent asks in a revision, each with a way to answer it. */
function Questions({ plan, questions, canComment }: { plan: PlanDetail; questions: string[]; canComment: boolean }) {
  const [answering, setAnswering] = useState<number | null>(null)
  if (!questions.length) return null
  return (
    <section className="grid gap-2 rounded-lg border border-amber-500/40 bg-amber-500/5 px-4 py-3">
      <h2 className="flex items-center gap-1.5 text-sm font-semibold">
        <HelpCircleIcon className="size-4 text-amber-600" />
        The agent asks
      </h2>
      <ol className="grid list-decimal gap-2 pl-5 text-sm">
        {questions.map((question, index) => (
          <li key={index} className="grid gap-1.5">
            <div className="flex items-start gap-2">
              <span className="min-w-0 flex-1">{question}</span>
              {canComment && answering !== index && (
                <Button variant="ghost" size="xs" onClick={() => setAnswering(index)}>
                  Answer
                </Button>
              )}
            </div>
            {answering === index && (
              <CommentComposer
                plan={plan}
                target={{}}
                initialBody={`> ${question}\n\n`}
                placeholder="Your answer"
                onDone={() => setAnswering(null)}
              />
            )}
          </li>
        ))}
      </ol>
    </section>
  )
}

function PlanView({ plan, tab }: { plan: PlanDetail; tab: Tab }) {
  const { detail } = useBoardContext()
  const mutate = usePlanMutation()
  const [actor] = useActor()
  const [, navigate] = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const [approving, setApproving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const latest = plan.revisions.at(-1)
  const requested = Number(searchParams.get('revision'))
  const viewing: PlanRevision | undefined = plan.revisions.find((r) => r.number === requested) ?? latest
  const onLatest = !!viewing && viewing.number === latest?.number
  const open = isOpenPlan(plan)
  const canComment = open && onLatest
  const drafts = plan.comments.filter((c) => c.pending && c.author === actor).length
  const base = planUrl(plan.boardId, plan.id)

  const threads = useMemo(() => threadsOf(plan.comments), [plan.comments])
  const docThreads = useMemo(
    () => threads.filter((t) => t.root.anchor && viewing && t.root.revision === viewing.number),
    [threads, viewing],
  )
  const threadsByItem = useMemo(() => {
    const map = new Map<string, Thread[]>()
    for (const thread of threads) {
      const key = thread.root.itemKey
      if (key && (!viewing || (thread.root.revision ?? 0) <= viewing.number))
        map.set(key, [...(map.get(key) ?? []), thread])
    }
    return map
  }, [threads, viewing])

  const busy = !!plan.run
  const approveBlocked = !latest
    ? 'The agent hasn’t drafted the plan yet'
    : busy
      ? 'The agent is writing a new revision: approve once it is in, or stop it'
      : null

  const showTab = (next: Tab) => navigate(`${base}${next === 'document' ? '' : `/${next}`}${location.search}`)
  const scrollTo = (id: string) =>
    setTimeout(() => {
      const element = document.getElementById(id)
      element?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      element?.animate([{ outline: '2px solid rgb(139 92 246 / 0.7)' }, { outline: '2px solid transparent' }], {
        duration: 1500,
      })
    }, 50)
  const jump = (thread: Thread) => {
    if (thread.root.anchor && viewing && isOutdated(thread, viewing.number)) return scrollTo(threadElementId(thread))
    if (thread.root.revision && thread.root.revision !== viewing?.number && thread.root.anchor) {
      setSearchParams({ revision: String(thread.root.revision) })
    }
    showTab(thread.root.itemKey ? 'tickets' : 'document')
    scrollTo(threadElementId(thread))
  }

  return (
    <main className="flex-1 overflow-y-auto">
      <header className="sticky top-0 z-20 border-b border-violet-500/30 bg-background/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
          <Button asChild variant="ghost" size="icon-sm" aria-label="Back to the board">
            <Link href={`/b/${plan.boardId}`}>
              <ArrowLeftIcon />
            </Link>
          </Button>
          <ClipboardListIcon className="size-5 shrink-0 text-violet-600 dark:text-violet-400" />
          <h1 className="min-w-0 truncate text-lg font-semibold">
            {plan.title} <span className="font-normal text-muted-foreground">{planRef(plan)}</span>
          </h1>
          <PlanStatusBadge status={plan.status} />
          {plan.revisions.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="xs" className="text-muted-foreground">
                  Revision {viewing?.number} of {plan.revision}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuRadioGroup
                  value={String(viewing?.number)}
                  onValueChange={(value) =>
                    setSearchParams(Number(value) === latest?.number ? {} : { revision: value })
                  }
                >
                  {[...plan.revisions].reverse().map((revision) => (
                    <DropdownMenuRadioItem key={revision.number} value={String(revision.number)}>
                      <div className="grid">
                        <span>
                          Revision {revision.number}
                          {revision.number === latest?.number && ' (latest)'}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {revision.author} · {formatRelative(revision.createdAt)}
                        </span>
                      </div>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <div className="ml-auto flex items-center gap-2">
            {open && <SendFeedbackButton plan={plan} drafts={drafts} />}
            {open && (
              <Tooltip>
                <TooltipTrigger asChild>
                  {/* A span, so the tooltip shows on a disabled button too. */}
                  <span>
                    <Button
                      size="sm"
                      disabled={!!approveBlocked}
                      onClick={() => setApproving(true)}
                      className="bg-violet-600 px-4 font-semibold text-white shadow-sm hover:bg-violet-600/90"
                    >
                      <ClipboardCheckIcon />
                      Approve
                    </Button>
                  </span>
                </TooltipTrigger>
                <TooltipContent>
                  {approveBlocked ?? `Create the ${plan.counts?.tickets ?? 0} tickets of revision ${latest?.number}`}
                </TooltipContent>
              </Tooltip>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label="More">
                  <EllipsisIcon />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {plan.run && (
                  <DropdownMenuItem onSelect={() => mutate(plan, () => api.stopPlanRun(plan.id))}>
                    <SquareIcon />
                    Stop the agent’s run
                  </DropdownMenuItem>
                )}
                {waitsForAgent(plan) && !plan.run && (
                  <DropdownMenuItem onSelect={() => mutate(plan, () => api.retryPlan(plan.id))}>
                    <RotateCwIcon />
                    Wake the agent for it
                  </DropdownMenuItem>
                )}
                {open && (
                  <DropdownMenuItem
                    onSelect={async () => {
                      await copyText(promptFor(plan))
                      toast.success('Prompt copied')
                    }}
                  >
                    <ClipboardCopyIcon />
                    Copy a prompt to draft it with Claude
                  </DropdownMenuItem>
                )}
                {open && (
                  <DropdownMenuItem onSelect={() => mutate(plan, () => api.discardPlan(plan.id))}>
                    <ArchiveXIcon />
                    Discard
                  </DropdownMenuItem>
                )}
                {plan.status === 'discarded' && (
                  <DropdownMenuItem onSelect={() => mutate(plan, () => api.reopenPlan(plan.id))}>
                    <ArchiveRestoreIcon />
                    Reopen
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(true)}>
                  <Trash2Icon />
                  Delete plan
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </header>

      <div className="mx-auto grid max-w-7xl gap-6 px-4 py-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="grid min-w-0 content-start gap-4">
          <StatusBanner plan={plan} />
          <GoalCard plan={plan} />
          {viewing && <Questions plan={plan} questions={viewing.proposal.questions} canComment={canComment} />}
          {viewing && !onLatest && (
            <p className="flex items-center gap-2 rounded-lg border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
              You’re looking at revision {viewing.number}; comments go on the latest.
              <Button variant="link" size="xs" className="h-auto p-0" onClick={() => setSearchParams({})}>
                Show revision {latest?.number}
              </Button>
            </p>
          )}

          {viewing ? (
            <>
              <nav className="flex border-b" aria-label="Plan">
                {TABS.map(({ tab: value, label, icon: Icon }) => {
                  if (value === 'changes' && viewing.number === 1) return null
                  const count =
                    value === 'tickets'
                      ? viewing.proposal.tickets.length
                      : value === 'document'
                        ? docThreads.filter((t) => !t.root.resolved).length || null
                        : null
                  return (
                    <button
                      key={value}
                      type="button"
                      onClick={() => showTab(value)}
                      aria-current={tab === value ? 'page' : undefined}
                      className={cn(
                        '-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm',
                        tab === value
                          ? 'border-violet-500 font-medium text-foreground'
                          : 'border-transparent text-muted-foreground hover:text-foreground',
                      )}
                    >
                      <Icon className="size-4" />
                      {label}
                      {count !== null && (
                        <span className="rounded-full bg-muted px-1.5 text-xs tabular-nums">{count}</span>
                      )}
                    </button>
                  )
                })}
              </nav>
              {tab === 'tickets' ? (
                <PlanProposalView
                  plan={plan}
                  proposal={viewing.proposal}
                  threadsByItem={threadsByItem}
                  canComment={canComment}
                />
              ) : tab === 'changes' ? (
                <PlanChanges
                  revisions={plan.revisions}
                  revision={viewing}
                  onShowTicket={(key) => {
                    showTab('tickets')
                    scrollTo(planTicketElementId(key))
                  }}
                />
              ) : (
                <div className="rounded-lg border bg-card py-3 pr-2">
                  <PlanDocument plan={plan} revision={viewing} threads={docThreads} canComment={canComment} />
                </div>
              )}
            </>
          ) : (
            <div className="grid gap-3 rounded-lg border border-dashed border-violet-500/30 p-6">
              {[0.9, 0.7, 0.8, 0.5].map((width, index) => (
                <div
                  key={index}
                  className="h-3 animate-pulse rounded bg-violet-500/10"
                  style={{ width: `${width * 100}%` }}
                />
              ))}
              <p className="pt-2 text-center text-sm text-muted-foreground">
                The write-up and its tickets show here once the agent posts its first revision.
              </p>
            </div>
          )}
        </div>
        <PlanSidebar
          plan={plan}
          threads={threads}
          viewing={viewing}
          canComment={open}
          onViewRevision={(number) => setSearchParams(number === latest?.number ? {} : { revision: String(number) })}
          onJump={jump}
        />
      </div>

      {latest && open && (
        <ApprovePlanDialog
          key={`${latest.number}-${approving}`}
          plan={plan}
          latest={latest}
          open={approving}
          onOpenChange={setApproving}
        />
      )}
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete plan ${planRef(plan)}?`}
        description={
          plan.status === 'applied'
            ? 'The tickets it created stay on the board; only the plan, its revisions and comments go.'
            : 'Its revisions and comments go with it. Nothing on the board changes.'
        }
        confirmLabel="Delete plan"
        onConfirm={async () => {
          const deleted = await mutate(plan, async () => {
            await api.deletePlan(plan.id)
            return true
          })
          if (deleted) navigate(`/b/${detail.board.id}`)
        }}
      />
    </main>
  )
}
