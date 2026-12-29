import type { PlanProposal, PlanTicket } from './domain.ts'

/** A plan ticket's reference to a ticket already on the board, rather than to another of the plan's: `#12`. */
export const BOARD_TICKET_REF = /^#(\d+)$/

/** Where the UI shows a plan. */
export const planUrl = (boardId: string, planId: string) => `/b/${boardId}/plans/${planId}`

/** Starting points for a goal: what a good one says, for the kinds of plans people make most. */
export const PLAN_STARTERS: Array<{ label: string; title: string; goal: string }> = [
  {
    label: 'Feature',
    title: 'New feature: ',
    goal: '## What\n\n\n## Why\n\n\n## Must have\n\n- \n\n## Out of scope\n\n- ',
  },
  {
    label: 'Refactor',
    title: 'Refactor ',
    goal: '## What to change\n\n\n## Why now\n\n\n## Constraints\n\n- Keep behavior the same\n- Ship it in small steps that each pass the checks',
  },
  {
    label: 'Bug bash',
    title: 'Fix: ',
    goal: '## Problems seen\n\n- \n\n## Where to look\n\n\nTurn each into a ticket that reproduces it first, then fixes it.',
  },
  {
    label: 'Tech debt',
    title: 'Clean up ',
    goal: '## Area\n\n\n## Pain points\n\n- \n\nFind what is worth doing, and order it by payoff.',
  },
]

/** Whether a title is only what a starter begins it with, such as "New feature:", and so says nothing of the plan. */
export const isBareStarterTitle = (title: string) =>
  PLAN_STARTERS.some((starter) => starter.title.trim() === title.trim())

/** How much of its goal a plan's title takes at most. */
const GOAL_TITLE_LENGTH = 80

/**
 * The first line someone wrote in a goal, without its markdown: not a line of a starter's template, nor a heading,
 * unless `headings`.
 */
function firstGoalLine(goal: string, headings = false) {
  const template = new Set(PLAN_STARTERS.flatMap((starter) => starter.goal.split('\n').map((line) => line.trim())))
  for (const line of goal.split('\n')) {
    if (template.has(line.trim()) || (!headings && /^\s*#{1,6}(\s|$)/.test(line))) continue
    const text = line
      .replace(/^\s*#{1,6}\s+/, '')
      .replace(/^\s*(?:(?:[-*+>]|\d+[.)])\s+)*(?:\[[ xX]\]\s+)?/, '')
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\*\*|`/g, '')
      .trim()
    if (/[\p{L}\p{N}]/u.test(text)) return text
  }
  return ''
}

/**
 * A plan's title: its own; when it has none, the first line of its goal; when it is only a starter's beginning, that
 * with the goal's first line.
 */
export function planTitle(title: string, goal: string) {
  const blank = !title.trim()
  if (!blank && !isBareStarterTitle(title)) return title
  const line = firstGoalLine(goal) || (blank ? firstGoalLine(goal, true) : '')
  if (!line) return title
  const short = line.length <= GOAL_TITLE_LENGTH ? line : `${line.slice(0, GOAL_TITLE_LENGTH).replace(/\s+\S*$/, '')}…`
  return blank ? short : `${title.trim()} ${short}`
}

/** What the board already has, for checking a proposal's references to it. */
export interface BoardRefs {
  /** Its epics' titles (matched case-insensitively). */
  epicTitles: string[]
  /** Its tickets' numbers. */
  ticketNumbers: number[]
}

/**
 * What a ticket waits for within the plan, by key: its blockers, and its sub-tickets (the board's agent doesn't claim
 * a ticket before its sub-tickets are finished). References to the board's tickets (`#12`) are left out.
 */
function waitsFor(tickets: PlanTicket[]) {
  const keys = new Set(tickets.map((ticket) => ticket.key))
  const edges = new Map<string, Set<string>>(tickets.map((ticket) => [ticket.key, new Set<string>()]))
  for (const ticket of tickets) {
    for (const blocker of ticket.blockedBy) if (keys.has(blocker)) edges.get(ticket.key)!.add(blocker)
    if (ticket.parent && keys.has(ticket.parent)) edges.get(ticket.parent)!.add(ticket.key)
  }
  return edges
}

/** A cycle in `edges` as the keys along it (the first repeated at the end), or null when there is none. */
function findCycle(edges: Map<string, Set<string>>): string[] | null {
  const state = new Map<string, 'visiting' | 'done'>()
  const path: string[] = []
  const visit = (key: string): string[] | null => {
    if (state.get(key) === 'done') return null
    if (state.get(key) === 'visiting') return [...path.slice(path.indexOf(key)), key]
    state.set(key, 'visiting')
    path.push(key)
    for (const next of edges.get(key) ?? []) {
      const cycle = visit(next)
      if (cycle) return cycle
    }
    path.pop()
    state.set(key, 'done')
    return null
  }
  for (const key of edges.keys()) {
    const cycle = visit(key)
    if (cycle) return cycle
  }
  return null
}

/**
 * What is wrong with a proposal, for its agent to fix before it is accepted: keys and epic titles used twice,
 * references to epics, parents and blockers that don't exist, and tickets that would wait for each other forever. Empty
 * when it is fine. Given the board's epics and tickets, references to those are checked too.
 */
export function proposalProblems(proposal: PlanProposal, board?: BoardRefs): string[] {
  const problems: string[] = []
  const epicKeys = new Set<string>()
  const titles = new Set<string>()
  for (const epic of proposal.epics) {
    if (epicKeys.has(epic.key)) problems.push(`Epic key ${epic.key} is used twice`)
    epicKeys.add(epic.key)
    // The board's epic titles are unique, whatever their case.
    const title = epic.title.toLowerCase()
    if (titles.has(title)) problems.push(`Epic title "${epic.title}" is used twice`)
    titles.add(title)
  }
  const ticketKeys = new Set<string>()
  for (const ticket of proposal.tickets) {
    if (ticketKeys.has(ticket.key)) problems.push(`Ticket key ${ticket.key} is used twice`)
    else if (epicKeys.has(ticket.key)) problems.push(`Key ${ticket.key} is both an epic's and a ticket's`)
    ticketKeys.add(ticket.key)
  }
  const epicTitles = new Set(board?.epicTitles.map((title) => title.toLowerCase()))
  const planEpicTitles = new Set(proposal.epics.map((epic) => epic.title.toLowerCase()))
  const ticketNumbers = new Set(board?.ticketNumbers)
  for (const ticket of proposal.tickets) {
    const { key } = ticket
    if (ticket.repeat) {
      if (ticket.parent !== null) {
        problems.push(`${key} repeats, so it can't be a sub-ticket: leave out its \`parent\` or its \`repeat\``)
      }
      const subtickets = proposal.tickets.filter((other) => other.parent === key).map((other) => other.key)
      if (subtickets.length) {
        problems.push(
          `${key} repeats, so it can't have sub-tickets: leave out its \`repeat\`, or the \`parent\` of ${subtickets.join(', ')}`,
        )
      }
    }
    if (ticket.epic !== null && !epicKeys.has(ticket.epic)) {
      const title = ticket.epic.toLowerCase()
      if (board && !epicTitles.has(title) && !planEpicTitles.has(title)) {
        problems.push(
          `${key}'s epic "${ticket.epic}" is neither the key of one of the plan's epics nor the title of one of the board's`,
        )
      }
    }
    if (ticket.parent !== null) {
      if (ticket.parent === key) problems.push(`${key} can't be its own parent`)
      else if (!ticketKeys.has(ticket.parent))
        problems.push(`${key}'s parent ${ticket.parent} isn't one of the plan's tickets`)
    }
    for (const blocker of ticket.blockedBy) {
      const number = BOARD_TICKET_REF.exec(blocker)?.[1]
      if (number) {
        if (board && !ticketNumbers.has(Number(number)))
          problems.push(`${key} is blocked by ${blocker}, which isn't on the board`)
      } else if (blocker === key) {
        problems.push(`${key} can't be blocked by itself`)
      } else if (!ticketKeys.has(blocker)) {
        problems.push(`${key} is blocked by ${blocker}, which is neither one of the plan's tickets nor a #number`)
      }
    }
  }
  const cycle = findCycle(waitsFor(proposal.tickets))
  if (cycle) {
    problems.push(
      `${cycle.join(' → ')} wait for each other, so none of them could ever start (a ticket waits for its blockers and for its sub-tickets)`,
    )
  }
  return problems
}

/**
 * The plan's tickets in the order they can be worked: in waves, the first of tickets that wait for none of the plan's
 * others, each next one of tickets that wait only for those of the waves before (see `waitsFor`). Keys in plan order
 * within a wave. Tickets in a cycle, which `proposalProblems` turns down, come last.
 */
export function planWaves(tickets: PlanTicket[]): string[][] {
  const edges = waitsFor(tickets)
  const wave = new Map<string, number>()
  const visiting = new Set<string>()
  const depth = (key: string): number => {
    const known = wave.get(key)
    if (known !== undefined) return known
    if (visiting.has(key)) return Number.POSITIVE_INFINITY
    visiting.add(key)
    let deepest = -1
    for (const next of edges.get(key) ?? []) deepest = Math.max(deepest, depth(next))
    visiting.delete(key)
    const own = deepest + 1
    wave.set(key, own)
    return own
  }
  const waves: string[][] = []
  const stuck: string[] = []
  for (const ticket of tickets) {
    const index = depth(ticket.key)
    if (!Number.isFinite(index)) stuck.push(ticket.key)
    else (waves[index] ??= []).push(ticket.key)
  }
  const ordered = waves.filter(Boolean)
  return stuck.length ? [...ordered, stuck] : ordered
}

/**
 * The order to create the plan's tickets in: each parent before its sub-tickets, which need it to exist. Otherwise in
 * plan order.
 */
export function creationOrder(tickets: PlanTicket[]): PlanTicket[] {
  const byKey = new Map(tickets.map((ticket) => [ticket.key, ticket]))
  const placed = new Set<string>()
  const order: PlanTicket[] = []
  const place = (ticket: PlanTicket, seen: Set<string>) => {
    if (placed.has(ticket.key) || seen.has(ticket.key)) return
    seen.add(ticket.key)
    const parent = ticket.parent ? byKey.get(ticket.parent) : undefined
    if (parent) place(parent, seen)
    placed.add(ticket.key)
    order.push(ticket)
  }
  for (const ticket of tickets) place(ticket, new Set())
  return order
}

/**
 * The key of the plan's epic a ticket's `epic` names: by its key, or by its title (case-insensitively). Null when it
 * names none of the plan's, e.g. one of the board's epics, or no epic.
 */
export function planEpicKey(proposal: Pick<PlanProposal, 'epics'>, ref: string | null): string | null {
  if (ref === null) return null
  const title = ref.toLowerCase()
  return (
    proposal.epics.find((epic) => epic.key === ref)?.key ??
    proposal.epics.find((epic) => epic.title.toLowerCase() === title)?.key ??
    null
  )
}

/**
 * The proposal without the given tickets, as approving it with them left out creates it: references to them (as a
 * parent or a blocker) are dropped, and epics none of the remaining tickets are in go too.
 */
export function withoutTickets(proposal: PlanProposal, exclude: Iterable<string>): PlanProposal {
  const left = new Set(exclude)
  if (!left.size) return proposal
  const tickets = proposal.tickets
    .filter((ticket) => !left.has(ticket.key))
    .map((ticket) => ({
      ...ticket,
      parent: ticket.parent && left.has(ticket.parent) ? null : ticket.parent,
      blockedBy: ticket.blockedBy.filter((blocker) => !left.has(blocker)),
    }))
  const usedEpics = new Set(tickets.map((ticket) => planEpicKey(proposal, ticket.epic)))
  return { ...proposal, tickets, epics: proposal.epics.filter((epic) => usedEpics.has(epic.key)) }
}

/** How a proposal's tickets changed from one revision to the next, by key. */
export interface ProposalChanges {
  added: string[]
  removed: string[]
  /** Keys of tickets in both whose content differs, with the fields that changed. */
  changed: { key: string; fields: string[] }[]
}

const TICKET_FIELDS = [
  'title',
  'description',
  'priority',
  'tags',
  'epic',
  'parent',
  'blockedBy',
  'estimate',
  'agentModel',
  'agentEffort',
  'repeat',
] as const satisfies readonly (keyof PlanTicket)[]

/** A ticket's field as it compares between revisions: left out is the same as null, here and as a repeat's `end`. */
function fieldValue(ticket: PlanTicket, field: (typeof TICKET_FIELDS)[number]) {
  if (field === 'repeat' && ticket.repeat) return JSON.stringify({ ...ticket.repeat, end: ticket.repeat.end ?? null })
  return JSON.stringify(ticket[field] ?? null)
}

export function proposalChanges(before: PlanProposal, after: PlanProposal): ProposalChanges {
  const old = new Map(before.tickets.map((ticket) => [ticket.key, ticket]))
  const keys = new Set(after.tickets.map((ticket) => ticket.key))
  const changed: ProposalChanges['changed'] = []
  for (const ticket of after.tickets) {
    const previous = old.get(ticket.key)
    if (!previous) continue
    const fields = TICKET_FIELDS.filter((field) => fieldValue(previous, field) !== fieldValue(ticket, field))
    if (fields.length) changed.push({ key: ticket.key, fields })
  }
  return {
    added: after.tickets.filter((ticket) => !old.has(ticket.key)).map((ticket) => ticket.key),
    removed: before.tickets.filter((ticket) => !keys.has(ticket.key)).map((ticket) => ticket.key),
    changed,
  }
}
