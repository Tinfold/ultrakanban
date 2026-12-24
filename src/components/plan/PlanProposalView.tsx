import {
  ChevronDownIcon,
  ChevronRightIcon,
  CornerLeftUpIcon,
  CpuIcon,
  ExternalLinkIcon,
  HourglassIcon,
  LayersIcon,
  ListTreeIcon,
  MessageSquarePlusIcon,
  RouteIcon,
  SparkleIcon,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link } from 'wouter'
import type { Color, PlanDetail, PlanProposal, PlanTicket } from '@shared/domain'
import { BOARD_TICKET_REF, planEpicKey, planWaves } from '@shared/plans'
import { Markdown } from '@/components/common/Markdown'
import { PriorityIcon } from '@/components/common/PriorityIcon'
import { RepeatBadge } from '@/components/common/RepeatBadge'
import { ColorDot } from '@/components/common/TagChip'
import { Button } from '@/components/ui/button'
import { swatch } from '@/lib/colors'
import { formatModel } from '@/lib/format'
import type { Thread } from '@/lib/plan-doc'
import { formatEnd } from '@/lib/repeat'
import { cn } from '@/lib/utils'
import { useBoardContext } from '../board/board-context'
import { CommentComposer, PlanThreadView } from './PlanThreads'
import { planTicketElementId, threadElementId } from './plan-utils'

const DEFAULT_COLOR: Color = 'violet'

interface Resolved {
  /** The proposal's epic a ticket belongs to, or the board's epic it names, by title. */
  epicOf: (ticket: PlanTicket) => { title: string; color: Color; existing: boolean; key: string | null } | null
  /** A tag's color, and whether the board has it already. */
  tagOf: (name: string) => { color: Color; existing: boolean }
}

function useResolved(proposal: PlanProposal): Resolved {
  const { detail } = useBoardContext()
  return useMemo(() => {
    const boardEpics = new Map(detail.epics.map((epic) => [epic.title.toLowerCase(), epic]))
    const boardTags = new Map(detail.tags.map((tag) => [tag.name.toLowerCase(), tag]))
    const planTags = new Map(proposal.tags.map((tag) => [tag.name.toLowerCase(), tag]))
    return {
      epicOf: (ticket) => {
        const key = planEpicKey(proposal, ticket.epic)
        const planned = key ? proposal.epics.find((epic) => epic.key === key) : undefined
        const title = planned?.title ?? ticket.epic
        if (!title) return null
        const existing = boardEpics.get(title.toLowerCase())
        return {
          title: existing?.title ?? title,
          color: existing?.color ?? planned?.color ?? DEFAULT_COLOR,
          existing: !!existing,
          key: key ?? null,
        }
      },
      tagOf: (name) => {
        const existing = boardTags.get(name.toLowerCase())
        return {
          color: existing?.color ?? planTags.get(name.toLowerCase())?.color ?? 'gray',
          existing: !!existing,
        }
      },
    }
  }, [detail.epics, detail.tags, proposal])
}

/** Something the plan would create, marked as new, or as the board's when it has one already. */
function NewBadge({ existing }: { existing: boolean }) {
  return existing ? null : (
    <span className="rounded-sm bg-violet-500/15 px-1 text-[9px] font-semibold tracking-wide text-violet-700 uppercase dark:text-violet-300">
      new
    </span>
  )
}

function PlanTag({ name, resolved }: { name: string; resolved: Resolved }) {
  const { color, existing } = resolved.tagOf(name)
  return (
    <span
      className={cn(
        'inline-flex h-5 items-center gap-1.5 rounded-full border bg-background/60 px-2 text-[11px] font-medium text-foreground/80',
        !existing && 'border-dashed border-violet-500/50',
      )}
      title={existing ? `Tag ${name}` : `New tag ${name}: created on approval`}
    >
      <ColorDot color={color} className="size-1.5" />
      {name}
    </span>
  )
}

/** A link to a ticket a proposed ticket refers to: another of the plan's, or one on the board. */
function TicketRef({
  value,
  created,
  onFocus,
}: {
  value: string
  created: Map<string, number>
  onFocus: (key: string) => void
}) {
  const { detail } = useBoardContext()
  const number = BOARD_TICKET_REF.exec(value)?.[1]
  if (number) {
    const ticket = detail.tickets.find((t) => t.number === Number(number))
    return ticket ? (
      <Link
        href={`/b/${detail.board.id}?ticket=${ticket.id}`}
        className="font-mono hover:underline"
        title={ticket.title}
      >
        {value}
      </Link>
    ) : (
      <span className="font-mono">{value}</span>
    )
  }
  const createdNumber = created.get(value)
  return (
    <a
      href={`#${planTicketElementId(value)}`}
      className="font-mono hover:underline"
      onMouseEnter={() => onFocus(value)}
      onClick={() => onFocus(value)}
    >
      {value}
      {createdNumber !== undefined && <span className="text-muted-foreground"> #{createdNumber}</span>}
    </a>
  )
}

interface TicketRowProps {
  plan: PlanDetail
  ticket: PlanTicket
  resolved: Resolved
  wave: number
  threads: Thread[]
  canComment: boolean
  created: Map<string, number>
  createdIds: Map<string, string>
  focus: { key: string; blockers: Set<string>; dependents: Set<string> } | null
  onFocus: (key: string | null) => void
  /** Whether it shows indented under its parent. */
  nested: boolean
}

function TicketRow({
  plan,
  ticket,
  resolved,
  wave,
  threads,
  canComment,
  created,
  createdIds,
  focus,
  onFocus,
  nested,
}: TicketRowProps) {
  const { detail } = useBoardContext()
  const [open, setOpen] = useState(false)
  const [commenting, setCommenting] = useState(false)
  const epic = resolved.epicOf(ticket)
  const number = created.get(ticket.key)
  const ticketId = createdIds.get(ticket.key)
  const openThreads = threads.filter((thread) => !thread.root.resolved).length

  return (
    <li
      id={planTicketElementId(ticket.key)}
      onMouseEnter={() => onFocus(ticket.key)}
      onMouseLeave={() => onFocus(null)}
      className={cn(
        'scroll-mt-28 rounded-lg border border-dashed border-violet-500/30 bg-card shadow-xs transition-[border-color,box-shadow]',
        focus?.key === ticket.key && 'border-solid border-violet-500/70 ring-1 ring-violet-500/30',
        focus?.blockers.has(ticket.key) && 'border-solid border-amber-500/70 ring-1 ring-amber-500/30',
        focus?.dependents.has(ticket.key) && 'border-solid border-sky-500/70 ring-1 ring-sky-500/30',
        nested && 'ml-6',
      )}
    >
      <div className="flex items-start gap-2 px-3 py-2">
        <button
          type="button"
          aria-expanded={open}
          aria-label={open ? 'Hide description' : 'Show description'}
          onClick={() => setOpen(!open)}
          className="mt-0.5 shrink-0 text-muted-foreground hover:text-foreground"
        >
          {open ? <ChevronDownIcon className="size-4" /> : <ChevronRightIcon className="size-4" />}
        </button>
        <div className="grid min-w-0 flex-1 gap-1.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <PriorityIcon priority={ticket.priority} className="size-3.5" />
            <span className="rounded-sm bg-violet-500/10 px-1 font-mono text-[11px] text-violet-700 dark:text-violet-300">
              {ticket.key}
            </span>
            {number !== undefined &&
              (ticketId ? (
                <Link
                  href={`/b/${detail.board.id}?ticket=${ticketId}`}
                  className="flex items-center gap-0.5 font-mono text-[11px] text-emerald-700 hover:underline dark:text-emerald-300"
                  title="The ticket approving the plan created"
                >
                  #{number}
                  <ExternalLinkIcon className="size-3" />
                </Link>
              ) : (
                <span className="font-mono text-[11px] text-muted-foreground line-through" title="Deleted since">
                  #{number}
                </span>
              ))}
            {number === undefined && plan.status === 'applied' && (
              <span
                className="rounded-sm border border-dashed px-1 text-[11px] text-muted-foreground"
                title="Unchecked when the plan was approved, so it was not created"
              >
                left out
              </span>
            )}
            <button type="button" onClick={() => setOpen(!open)} className="min-w-0 text-left text-sm font-medium">
              {ticket.title}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
            {epic && (
              <span
                style={swatch(epic.color)}
                className="inline-flex h-5 items-center gap-1 rounded-md bg-(--swatch)/12 px-1.5 font-medium text-(--swatch)"
              >
                <LayersIcon className="size-3" />
                {epic.title}
                <NewBadge existing={epic.existing} />
              </span>
            )}
            {ticket.tags.map((tag) => (
              <PlanTag key={tag} name={tag} resolved={resolved} />
            ))}
            {ticket.estimate && (
              <span className="rounded-sm border px-1 font-medium leading-4" title="Estimated size">
                {ticket.estimate}
              </span>
            )}
            {(ticket.agentModel || ticket.agentEffort) && (
              <span className="flex items-center gap-1 font-mono" title="The model and effort its agent works it with">
                <CpuIcon className="size-3" />
                {[ticket.agentModel && formatModel(ticket.agentModel), ticket.agentEffort].filter(Boolean).join(' · ')}
              </span>
            )}
            {ticket.repeat && <PlanRepeat repeat={ticket.repeat} />}
            {ticket.parent && (
              <span className="flex items-center gap-1">
                <CornerLeftUpIcon className="size-3" />
                under <TicketRef value={ticket.parent} created={created} onFocus={onFocus} />
              </span>
            )}
            {ticket.blockedBy.length > 0 && (
              <span className="flex flex-wrap items-center gap-1 text-amber-700 dark:text-amber-300">
                <HourglassIcon className="size-3" />
                waits for{' '}
                {ticket.blockedBy.map((blocker, index) => (
                  <span key={blocker}>
                    <TicketRef value={blocker} created={created} onFocus={onFocus} />
                    {index < ticket.blockedBy.length - 1 && ','}
                  </span>
                ))}
              </span>
            )}
            <span className="ml-auto flex items-center gap-2">
              <span title="When it can start: after the tickets of the waves before it" className="tabular-nums">
                wave {wave}
              </span>
              {openThreads > 0 && <span className="text-amber-700 dark:text-amber-300">{openThreads} open</span>}
              {canComment && (
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Comment on ${ticket.key}`}
                  title="Comment on this ticket"
                  onClick={() => setCommenting(true)}
                >
                  <MessageSquarePlusIcon />
                </Button>
              )}
            </span>
          </div>
        </div>
      </div>
      {open && (
        <div className="border-t border-dashed border-violet-500/20 px-3 py-2.5 pl-9">
          {ticket.description.trim() ? (
            <Markdown className="text-[13px]">{ticket.description}</Markdown>
          ) : (
            <p className="text-xs text-muted-foreground italic">No description.</p>
          )}
        </div>
      )}
      {(threads.length > 0 || commenting) && (
        <div className="grid gap-2 border-t border-dashed border-violet-500/20 bg-muted/20 p-2 pl-9">
          {threads.map((thread) => (
            <PlanThreadView
              key={thread.root.id}
              id={threadElementId(thread)}
              plan={plan}
              thread={thread}
              canReply={canComment}
            />
          ))}
          {commenting && (
            <CommentComposer
              plan={plan}
              target={{ itemKey: ticket.key }}
              placeholder={`What should change about ${ticket.key}?`}
              onDone={() => setCommenting(false)}
            />
          )}
        </div>
      )}
    </li>
  )
}

/** When a proposed ticket repeats: the badge it will have, with its end and time zone spelled out. */
function PlanRepeat({ repeat }: { repeat: NonNullable<PlanTicket['repeat']> }) {
  const { schedule, timeZone, end = null } = repeat
  const details = [formatEnd(end), timeZone ?? "server's time zone"].filter(Boolean).join(' · ')
  return (
    <span className="flex min-w-0 items-center gap-1">
      <RepeatBadge schedule={schedule} end={end} />
      <span>{details}</span>
    </span>
  )
}

/** A summary of the proposal in numbers, at the top of its tab. */
function Stat({ label, value, hint }: { label: string; value: number | string; hint?: string }) {
  return (
    <div className="grid gap-0.5 rounded-lg border bg-card px-3 py-2" title={hint}>
      <span className="text-lg leading-none font-semibold tabular-nums">{value}</span>
      <span className="text-[11px] text-muted-foreground">{label}</span>
    </div>
  )
}

/** Tickets in their epics, parents before their sub-tickets; tickets without an epic last. */
function byEpic(proposal: PlanProposal, resolved: Resolved) {
  const groups = new Map<string, { epic: ReturnType<Resolved['epicOf']>; description: string; tickets: PlanTicket[] }>()
  const keyOf = (ticket: PlanTicket) => resolved.epicOf(ticket)?.title.toLowerCase() ?? ''
  for (const epic of proposal.epics) {
    groups.set(epic.title.toLowerCase(), {
      epic: resolved.epicOf({ epic: epic.key } as PlanTicket),
      description: epic.description,
      tickets: [],
    })
  }
  for (const ticket of proposal.tickets) {
    const key = keyOf(ticket)
    if (!groups.has(key)) groups.set(key, { epic: resolved.epicOf(ticket), description: '', tickets: [] })
    groups.get(key)!.tickets.push(ticket)
  }
  const none = groups.get('')
  groups.delete('')
  if (none) groups.set('', none)
  // Sub-tickets right after their parent.
  for (const group of groups.values()) {
    const keys = new Set(group.tickets.map((t) => t.key))
    const ordered: PlanTicket[] = []
    const visit = (ticket: PlanTicket) => {
      ordered.push(ticket)
      for (const child of group.tickets.filter((t) => t.parent === ticket.key)) visit(child)
    }
    for (const ticket of group.tickets.filter((t) => !t.parent || !keys.has(t.parent))) visit(ticket)
    group.tickets = ordered
  }
  return [...groups.values()].filter((group) => group.tickets.length > 0 || group.epic)
}

/**
 * What a revision proposes, as it will land on the board: its tickets by epic or in the order they can be worked, with
 * their tags, blockers and sub-tickets, and comments on each. Hovering a ticket lights up what it waits for (amber) and
 * what waits for it (blue).
 */
export function PlanProposalView({
  plan,
  proposal,
  threadsByItem,
  canComment,
}: {
  plan: PlanDetail
  proposal: PlanProposal
  threadsByItem: Map<string, Thread[]>
  canComment: boolean
}) {
  const resolved = useResolved(proposal)
  const [view, setView] = useState<'epics' | 'waves'>('epics')
  const [focusKey, setFocusKey] = useState<string | null>(null)
  const waves = useMemo(() => planWaves(proposal.tickets), [proposal.tickets])
  const waveOf = useMemo(() => {
    const map = new Map<string, number>()
    waves.forEach((keys, index) => keys.forEach((key) => map.set(key, index + 1)))
    return map
  }, [waves])
  const created = useMemo(
    () => new Map(plan.tickets.flatMap((t) => (t.number !== null ? [[t.key, t.number] as const] : []))),
    [plan.tickets],
  )
  const createdIds = useMemo(
    () => new Map(plan.tickets.flatMap((t) => (t.ticketId ? [[t.key, t.ticketId] as const] : []))),
    [plan.tickets],
  )
  const focus = useMemo(() => {
    if (!focusKey) return null
    const ticket = proposal.tickets.find((t) => t.key === focusKey)
    if (!ticket) return null
    const dependents = new Set(proposal.tickets.filter((t) => t.blockedBy.includes(focusKey)).map((t) => t.key))
    return { key: focusKey, blockers: new Set(ticket.blockedBy), dependents }
  }, [focusKey, proposal.tickets])

  const newEpics = proposal.epics.filter((epic) => !resolved.epicOf({ epic: epic.key } as PlanTicket)?.existing)
  const newTags = new Set(
    proposal.tickets
      .flatMap((t) => t.tags)
      .filter((tag) => !resolved.tagOf(tag).existing)
      .map((t) => t.toLowerCase()),
  )
  const sizes = proposal.tickets.reduce<Record<string, number>>((count, t) => {
    if (t.estimate) count[t.estimate] = (count[t.estimate] ?? 0) + 1
    return count
  }, {})

  const row = (ticket: PlanTicket, nested = false) => (
    <TicketRow
      nested={nested}
      key={ticket.key}
      plan={plan}
      ticket={ticket}
      resolved={resolved}
      wave={waveOf.get(ticket.key) ?? 1}
      threads={threadsByItem.get(ticket.key) ?? []}
      canComment={canComment}
      created={created}
      createdIds={createdIds}
      focus={focus}
      onFocus={setFocusKey}
    />
  )

  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        <Stat label={proposal.tickets.length === 1 ? 'ticket' : 'tickets'} value={proposal.tickets.length} />
        <Stat
          label={`${proposal.epics.length === 1 ? 'epic' : 'epics'}${newEpics.length ? ` (${newEpics.length} new)` : ''}`}
          value={proposal.epics.length}
          hint="Epics with a board epic's title are reused rather than created"
        />
        <Stat label={newTags.size === 1 ? 'new tag' : 'new tags'} value={newTags.size} />
        <Stat
          label={waves.length === 1 ? 'wave' : 'waves'}
          value={waves.length}
          hint="Rounds of work: each wave's tickets can start once the waves before it are done"
        />
        <Stat
          label="sizes"
          value={
            Object.entries(sizes)
              .map(([size, count]) => `${count}${size}`)
              .join(' ') || '–'
          }
          hint="Estimated sizes of the tickets"
        />
      </div>

      {proposal.tags.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <SparkleIcon className="size-3.5" />
          Tags
          {proposal.tags.map((tag) => (
            <PlanTag key={tag.name} name={tag.name} resolved={resolved} />
          ))}
        </div>
      )}

      <div className="flex items-center gap-1">
        <Button
          variant={view === 'epics' ? 'secondary' : 'ghost'}
          size="sm"
          aria-pressed={view === 'epics'}
          onClick={() => setView('epics')}
        >
          <ListTreeIcon />
          By epic
        </Button>
        <Button
          variant={view === 'waves' ? 'secondary' : 'ghost'}
          size="sm"
          aria-pressed={view === 'waves'}
          onClick={() => setView('waves')}
        >
          <RouteIcon />
          Order of work
        </Button>
        <span className="ml-auto hidden text-[11px] text-muted-foreground sm:inline">
          Hover a ticket: <span className="text-amber-700 dark:text-amber-300">what it waits for</span> ·{' '}
          <span className="text-sky-700 dark:text-sky-300">what waits for it</span>
        </span>
      </div>

      {view === 'epics' ? (
        byEpic(proposal, resolved).map((group, index) => (
          <section key={group.epic?.title ?? `none-${index}`} className="grid gap-2">
            <header className="flex flex-wrap items-center gap-2">
              {group.epic ? (
                <span
                  style={swatch(group.epic.color)}
                  className="inline-flex items-center gap-1.5 text-sm font-semibold text-(--swatch)"
                >
                  <LayersIcon className="size-4" />
                  {group.epic.title}
                </span>
              ) : (
                <span className="text-sm font-semibold text-muted-foreground">No epic</span>
              )}
              {group.epic && <NewBadge existing={group.epic.existing} />}
              <span className="text-xs text-muted-foreground tabular-nums">{group.tickets.length}</span>
              {group.epic?.key && (threadsByItem.get(group.epic.key)?.length ?? 0) > 0 && (
                <span className="text-xs text-amber-700 dark:text-amber-300">
                  {threadsByItem.get(group.epic.key)!.length} comments
                </span>
              )}
            </header>
            {group.description && <Markdown className="text-xs text-muted-foreground">{group.description}</Markdown>}
            {group.epic?.key &&
              threadsByItem
                .get(group.epic.key)
                ?.map((thread) => (
                  <PlanThreadView
                    key={thread.root.id}
                    id={threadElementId(thread)}
                    plan={plan}
                    thread={thread}
                    canReply={canComment}
                  />
                ))}
            <ul className="grid gap-1.5">
              {group.tickets.map((ticket) =>
                row(ticket, !!ticket.parent && group.tickets.some((t) => t.key === ticket.parent)),
              )}
            </ul>
          </section>
        ))
      ) : (
        <ol className="grid gap-4">
          {waves.map((keys, index) => (
            <li key={index} className="grid gap-2">
              <header className="flex items-center gap-2 text-sm font-semibold">
                <span className="grid size-6 place-items-center rounded-full bg-violet-600 text-xs text-white tabular-nums">
                  {index + 1}
                </span>
                {index === 0 ? 'Can start right away' : `After wave ${index}`}
                <span className="text-xs font-normal text-muted-foreground">
                  {keys.length} {keys.length === 1 ? 'ticket' : 'tickets'} in parallel
                </span>
              </header>
              <ul className="grid gap-1.5">
                {keys.map((key) => {
                  const ticket = proposal.tickets.find((t) => t.key === key)
                  return ticket ? row(ticket) : null
                })}
              </ul>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
