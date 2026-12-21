import {
  type ApiErrorBody,
  type BoardDetail,
  OVERVIEW_ACTIVITY_LIMIT,
  OVERVIEW_RANGES,
  parseLocalPullRequestUrl,
  type Plan,
} from '@shared/domain'
import type { BoardExport } from '@shared/schemas'
import {
  defaultAgentServices,
  defaultSetup,
  emptyAgentSuggestion,
  emptyBoardDetail,
  emptyClaudeUsage,
  emptyDiff,
  emptyDiskUsage,
  emptyMergePlan,
  emptyOverview,
  emptyPlanDetail,
  noAppUpdate,
  readyRepository,
} from './empty.ts'
import { changedBoards, type DemoWorld } from './world.ts'

export interface MockResponse {
  status: number
  /** The answer's JSON; undefined for an answer without a body (204). */
  json?: unknown
}

export interface RouteResult extends MockResponse {
  /** The world after the call: the same object unless a handler changed it. */
  world: DemoWorld
  /** The boards a handler changed. */
  changedBoardIds: string[]
}

export interface HandlerContext {
  /** The path's `:name` parts. */
  params: Record<string, string>
  query: URLSearchParams
  /** The request's JSON, or its `FormData` for an upload. */
  body: unknown
  /** The world as it was when the call came in. */
  world: DemoWorld
  /** Replaces the world with what `fn` makes of it, and says which boards that changed. */
  update: (fn: (world: DemoWorld) => DemoWorld) => string[]
}

export type Handler = (context: HandlerContext) => MockResponse
/** Answers to writes, by method and path under `/api`, e.g. `POST /plans/:id/approve`. */
export type Handlers = Readonly<Record<string, Handler>>

class NotFound extends Error {}
class BadRequest extends Error {}

const errorResponse = (status: number, code: string, message: string): MockResponse => {
  const json: ApiErrorBody = { error: { code, message } }
  return { status, json }
}

/** The path's parameters if it matches a pattern such as `/boards/:boardId`, otherwise null. */
function matchPath(pattern: string, path: string): Record<string, string> | null {
  const expected = pattern.split('/')
  const actual = path.split('/')
  if (expected.length !== actual.length) return null
  const params: Record<string, string> = {}
  for (const [i, part] of expected.entries()) {
    if (part.startsWith(':')) {
      if (!actual[i]) return null
      params[part.slice(1)] = decodeURIComponent(actual[i])
    } else if (part !== actual[i]) return null
  }
  return params
}

function findBoard(world: DemoWorld, id: string): BoardDetail {
  const detail = world.boardDetails?.[id]
  if (detail) return detail
  const board = world.boards.find((other) => other.id === id)
  if (!board) throw new NotFound(`Board "${id}" not found`)
  return emptyBoardDetail(board)
}

function assertTicket(world: DemoWorld, id: string) {
  const details = Object.values(world.boardDetails ?? {})
  if (!details.some(({ tickets }) => tickets.some((ticket) => ticket.id === id))) {
    throw new NotFound(`Ticket "${id}" not found`)
  }
}

function assertColumn(world: DemoWorld, id: string) {
  const details = Object.values(world.boardDetails ?? {})
  if (!details.some(({ columns }) => columns.some((column) => column.id === id))) {
    throw new NotFound(`Column "${id}" not found`)
  }
}

function findPlan(world: DemoWorld, id: string) {
  const detail = world.planDetails?.[id]
  if (detail) return detail
  const plan = Object.values(world.plans ?? {})
    .flat()
    .find((other: Plan) => other.id === id)
  if (!plan) throw new NotFound(`Plan "${id}" not found`)
  return emptyPlanDetail(plan)
}

function findLocalPullRequest(world: DemoWorld, boardId: string, number: string) {
  findBoard(world, boardId)
  const found = world.localPullRequests?.[boardId]?.find(({ detail }) => detail.number === Number(number))
  if (!found) throw new NotFound(`Local pull request "${boardId}#${number}" not found`)
  return found
}

function overviewRange(query: URLSearchParams) {
  const value = query.get('days') ?? '14'
  const days = OVERVIEW_RANGES.find((range) => String(range) === value)
  if (!days) throw new BadRequest(`days must be one of ${OVERVIEW_RANGES.join(', ')}`)
  return days
}

/** The board as its export file, like the server's `exportBoard`. */
function exportBoard(world: DemoWorld, id: string): BoardExport {
  const { board, columns, tags, epics, tickets } = findBoard(world, id)
  const columnName = (columnId: string | null) => columns.find((column) => column.id === columnId)?.name ?? null
  const indexOf = (items: readonly { id: string }[], itemId: string | null) => {
    const index = items.findIndex((item) => item.id === itemId)
    return index < 0 ? null : index
  }
  return {
    format: 'ultrakanban/board@1',
    board: {
      name: board.name,
      description: board.description,
      reviewColumn: columnName(board.reviewColumnId),
      doneColumn: columnName(board.doneColumnId),
    },
    columns: columns.map(({ name, color, wipLimit }) => ({ name, color, wipLimit })),
    tags: tags.map(({ name, color }) => ({ name, color })),
    epics: epics.map(({ title, description, color }) => ({ title, description, color })),
    tickets: tickets.map((ticket) => ({
      title: ticket.title,
      description: ticket.description,
      column: columnName(ticket.columnId) ?? '',
      priority: ticket.priority,
      tags: tags.filter((tag) => ticket.tagIds.includes(tag.id)).map((tag) => tag.name),
      assignee: ticket.assignee,
      dueDate: ticket.dueDate,
      agentEffort: ticket.agentEffort,
      agentModel: ticket.agentModel,
      agentDocker: ticket.agentDocker,
      noAutoMerge: ticket.noAutoMerge,
      agentUltracode: ticket.agentUltracode,
      repeat: ticket.repeat,
      pullRequest:
        ticket.pullRequest && !parseLocalPullRequestUrl(ticket.pullRequest.url)
          ? { url: ticket.pullRequest.url, state: ticket.pullRequest.state, title: ticket.pullRequest.title }
          : null,
      comments: (world.activity?.[ticket.id] ?? []).flatMap((entry) =>
        entry.type === 'comment' ? [{ actor: entry.actor, body: entry.data.body, createdAt: entry.createdAt }] : [],
      ),
      parent: indexOf(tickets, ticket.parentId),
      epic: indexOf(epics, ticket.epicId),
    })),
  }
}

type Reader = (world: DemoWorld, params: Record<string, string>, query: URLSearchParams) => unknown

/** Every `GET` the app sends (see `src/lib/api.ts`), by path under `/api`. */
const READERS: Readonly<Record<string, Reader>> = {
  '/boards': (world) => world.boards,
  '/boards/:boardId': (world, { boardId }, query) => {
    const detail = findBoard(world, boardId)
    if (query.get('archived') === 'true') return { ...detail, archivedCount: 0 }
    const tickets = detail.tickets.filter((ticket) => !ticket.archived)
    return { ...detail, tickets, archivedCount: detail.tickets.length - tickets.length }
  },
  '/boards/:boardId/export': (world, { boardId }) => exportBoard(world, boardId),
  '/boards/:boardId/plans': (world, { boardId }, query) => {
    findBoard(world, boardId)
    const statuses = query.getAll('status')
    return (world.plans?.[boardId] ?? []).filter((plan) => !statuses.length || statuses.includes(plan.status))
  },
  '/boards/:boardId/agent-suggestion': (world, { boardId }) => {
    findBoard(world, boardId)
    return world.agentSuggestions?.[boardId] ?? emptyAgentSuggestion()
  },
  '/boards/:boardId/disk-usage': (world, { boardId }) => {
    findBoard(world, boardId)
    return world.diskUsage?.[boardId] ?? emptyDiskUsage()
  },
  '/boards/:boardId/merge-plan': (world, { boardId }) => {
    findBoard(world, boardId)
    return world.mergePlans?.[boardId] ?? emptyMergePlan()
  },
  '/boards/:boardId/merge-run': (world, { boardId }) => {
    findBoard(world, boardId)
    return world.mergeRuns?.[boardId] ?? null
  },
  '/boards/:boardId/pull-requests/:number': (world, { boardId, number }) =>
    findLocalPullRequest(world, boardId, number).detail,
  '/boards/:boardId/pull-requests/:number/diff': (world, { boardId, number }) => {
    const { detail, diff } = findLocalPullRequest(world, boardId, number)
    return diff ?? emptyDiff(detail)
  },
  '/boards/:boardId/pull-requests/:number/commits': (world, { boardId, number }) =>
    findLocalPullRequest(world, boardId, number).commits ?? [],
  '/columns/:columnId/idle-tickets': (world, { columnId }) => {
    assertColumn(world, columnId)
    return world.idleTickets?.[columnId] ?? []
  },
  '/plans/:planId': (world, { planId }) => findPlan(world, planId),
  '/tickets/:ticketId/activity': (world, { ticketId }) => {
    assertTicket(world, ticketId)
    return world.activity?.[ticketId] ?? []
  },
  '/tickets/:ticketId/runs': (world, { ticketId }) => {
    assertTicket(world, ticketId)
    return world.runs?.[ticketId] ?? []
  },
  '/tickets/:ticketId/run': (world, { ticketId }) => {
    assertTicket(world, ticketId)
    return world.liveRuns?.[ticketId] ?? null
  },
  '/tickets/:ticketId/attachments': (world, { ticketId }) => {
    assertTicket(world, ticketId)
    return world.attachments?.[ticketId] ?? []
  },
  '/github': (world) => ({
    auth: world.github === undefined ? (world.setup ?? defaultSetup()).github.auth : world.github,
  }),
  '/local-repository': (world, _params, query) => {
    const path = query.get('path') ?? ''
    return world.localRepositories?.[path] ?? readyRepository(path)
  },
  '/overview': (world, _params, query) => {
    const days = overviewRange(query)
    return world.overviews?.[days] ?? emptyOverview(days)
  },
  '/overview/activity': (world, _params, query) => {
    const since = Date.now() - overviewRange(query) * 24 * 60 * 60_000
    const board = query.get('board')
    return (world.overviewActivity ?? [])
      .filter((entry) => Date.parse(entry.createdAt) >= since && (!board || entry.ticket.boardId === board))
      .slice(0, OVERVIEW_ACTIVITY_LIMIT)
  },
  '/system/update': (world) => world.appUpdate ?? noAppUpdate(),
  '/system/claude-usage': (world) => world.claudeUsage ?? emptyClaudeUsage(),
  '/system/setup': (world) => world.setup ?? defaultSetup(),
  '/system/agents/services': (world) =>
    world.agentServices ??
    defaultAgentServices(world.boards.filter((board) => board.agentEnabled).map((board) => board.id)),
}

function read(world: DemoWorld, path: string, query: URLSearchParams): MockResponse {
  for (const [pattern, reader] of Object.entries(READERS)) {
    const params = matchPath(pattern, path)
    if (!params) continue
    try {
      return { status: 200, json: reader(world, params, query) }
    } catch (error) {
      if (error instanceof NotFound) return errorResponse(404, 'not_found', error.message)
      if (error instanceof BadRequest) return errorResponse(400, 'bad_request', error.message)
      throw error
    }
  }
  console.warn(`Mock API: no answer for GET ${path}`)
  return errorResponse(404, 'not_found', `No route for GET ${path}`)
}

/**
 * Answers an API call from the world. `url` is absolute or a path, with its `/api`. A `GET` reads the world; any other
 * method goes to the first handler that matches, or is answered with an empty 204 when none does. The world passed in
 * is left as it is: the result has the one after the call.
 */
export function route(
  world: DemoWorld,
  method: string,
  url: string,
  body?: unknown,
  handlers: Handlers = {},
): RouteResult {
  const { pathname, searchParams: query } = new URL(url, 'http://demo.invalid')
  const path = pathname.replace(/^\/api(?=\/)/, '')
  const verb = method.toUpperCase()
  if (verb === 'GET') return { ...read(world, path, query), world, changedBoardIds: [] }

  for (const [key, handler] of Object.entries(handlers)) {
    const [handledMethod, pattern] = key.split(' ')
    const params = handledMethod === verb && pattern ? matchPath(pattern, path) : null
    if (!params) continue
    let current = world
    const response = handler({
      params,
      query,
      body,
      world,
      update: (fn) => {
        const before = current
        current = fn(before)
        return changedBoards(before, current)
      },
    })
    return { ...response, world: current, changedBoardIds: changedBoards(world, current) }
  }
  const answer = answerOwnWrite(world, verb, path)
  if (answer) return { ...answer, world, changedBoardIds: [] }
  console.warn(`Mock API: no handler for ${verb} ${path}`)
  return { status: 204, world, changedBoardIds: [] }
}

/**
 * The writes the router answers itself when no handler of the scene does: those that change nothing and that the app
 * sends without being asked to, such as the ticket dialog's question to Jev.
 */
function answerOwnWrite(world: DemoWorld, verb: string, path: string): MockResponse | null {
  const params = verb === 'POST' ? matchPath('/boards/:boardId/jev-suggestion', path) : null
  if (!params) return null
  const suggestion = world.jevSuggestions?.[params.boardId]
  if (suggestion) return { status: 200, json: suggestion }
  return errorResponse(409, 'jev_unavailable', 'Jev needs a TypeSafe key; set one up in the setup page')
}
