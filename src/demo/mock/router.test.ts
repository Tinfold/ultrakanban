import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { beforeEach, describe, mock, test } from 'node:test'
import type { ApiErrorBody, BoardDetail, JevSuggestion, Overview, SetupStatus } from '@shared/domain'
import {
  attachment,
  boardDetail,
  claudeUsage,
  commentEntry,
  liveRun,
  localPullRequest,
  planDetail,
  resetIds,
  runRecord,
} from './builders.ts'
import { installMockApi, type MockWindow } from './install.ts'
import { type Handlers, route } from './router.ts'
import { createWorld, type DemoWorld, withBoard } from './world.ts'

/** Every `GET` of `src/lib/api.ts`, written as it is there, with the path to ask the small world for. */
const GETS: Record<string, string> = {
  '/boards': '/boards',
  '/boards/${boardId}?archived=true': '/boards/board-1?archived=true',
  '/boards/${boardId}/export': '/boards/board-1/export',
  '/columns/${columnId}/idle-tickets': '/columns/column-1/idle-tickets',
  "/boards/${boardId}/plans${search.size ? `?${search}` : ''}": '/boards/board-1/plans?status=review&status=drafting',
  '/plans/${planId}': '/plans/plan-1',
  '/boards/${boardId}/agent-suggestion?${search}': '/boards/board-1/agent-suggestion?title=Fix&steps=2&tag=bug',
  '/tickets/${ticketId}/activity': '/tickets/ticket-1/activity',
  '/tickets/${ticketId}/runs': '/tickets/ticket-1/runs',
  '/tickets/${ticketId}/run': '/tickets/ticket-1/run',
  '/github': '/github',
  '/local-repository${query({ path })}': '/local-repository?path=%2Fsrc%2Fapp',
  '/tickets/${ticketId}/attachments': '/tickets/ticket-1/attachments',
  '/boards/${boardId}/disk-usage': '/boards/board-1/disk-usage',
  '/boards/${boardId}/pull-requests/${number}': '/boards/board-1/pull-requests/1',
  '/boards/${boardId}/pull-requests/${number}/diff': '/boards/board-1/pull-requests/1/diff',
  '/boards/${boardId}/pull-requests/${number}/commits': '/boards/board-1/pull-requests/1/commits',
  '/boards/${boardId}/merge-plan': '/boards/board-1/merge-plan',
  '/boards/${boardId}/merge-run': '/boards/board-1/merge-run',
  '/overview${query({ days: String(days) })}': '/overview?days=7',
  '/overview/activity${query({ days: String(days), board })}': '/overview/activity?days=7&board=board-1',
  '/system/update': '/system/update',
  '/system/claude-usage': '/system/claude-usage',
  '/system/setup': '/system/setup',
  '/system/agents/services': '/system/agents/services',
}

function smallWorld(): DemoWorld {
  const first = boardDetail({
    epics: ['Launch'],
    tickets: [
      { title: 'Fix the login', column: 'Todo', tags: ['bug'], epic: 'Launch' },
      { title: 'Old one', column: 'Done', archived: true, epic: 'Launch' },
    ],
  })
  const second = boardDetail({ board: { name: 'Second' } })
  const plan = planDetail()
  return createWorld([first, second], {
    plans: { 'board-1': [plan] },
    planDetails: { [plan.id]: plan },
    activity: { 'ticket-1': [commentEntry({ ticketId: 'ticket-1', body: 'Hello' })] },
    runs: { 'ticket-1': [runRecord()] },
    liveRuns: { 'ticket-1': liveRun() },
    attachments: { 'ticket-1': [attachment()] },
    localPullRequests: { 'board-1': [{ detail: localPullRequest() }] },
    claudeUsage: claudeUsage(),
  })
}

/** A world with only what a path has to name, so every other slice is missing. */
function bareWorld(): DemoWorld {
  const { boards, boardDetails } = createWorld([boardDetail({ tickets: [{}] })])
  return {
    boards,
    boardDetails,
    plans: { 'board-1': [planDetail()] },
    localPullRequests: { 'board-1': [{ detail: localPullRequest() }] },
  }
}

const renameBoard = (world: DemoWorld, id: string, name: string) => {
  const detail = world.boardDetails?.[id]
  assert.ok(detail)
  return withBoard(world, { ...detail, board: { ...detail.board, name } })
}

beforeEach(() => {
  resetIds()
  mock.restoreAll()
})

describe('reading the world', () => {
  test('GETS lists every GET of src/lib/api.ts', () => {
    const source = readFileSync(new URL('../../lib/api.ts', import.meta.url), 'utf8')
    const calls = source.split('\n').filter((line) => line.includes("'GET'"))
    const paths = calls.map((line) => /'GET', (['`])(.*)\1\)/.exec(line)?.[2])
    assert.ok(paths.length > 20)
    assert.deepEqual(paths.toSorted(), Object.keys(GETS).toSorted())
  })

  for (const path of Object.values(GETS)) {
    test(`GET ${path}`, () => {
      const warn = mock.method(console, 'warn', () => {})
      for (const build of [smallWorld, bareWorld]) {
        resetIds()
        const { status, json } = route(build(), 'GET', `/api${path}`)
        assert.equal(status, 200)
        assert.notEqual(json, undefined)
      }
      assert.equal(warn.mock.callCount(), 0)
    })
  }

  test('answers with what the world has', () => {
    const world = smallWorld()
    const json = (path: string) => route(world, 'GET', `/api${path}`).json
    assert.deepEqual(json('/boards'), world.boards)
    assert.deepEqual(json('/tickets/ticket-1/activity'), world.activity?.['ticket-1'])
    assert.deepEqual(json('/tickets/ticket-1/run'), world.liveRuns?.['ticket-1'])
    assert.deepEqual(json('/boards/board-1/plans?status=review'), world.plans?.['board-1'])
    assert.deepEqual(json('/boards/board-1/plans?status=applied'), [])
  })

  test('leaves archived tickets out unless asked', () => {
    const world = smallWorld()
    const all = route(world, 'GET', '/api/boards/board-1?archived=true').json as BoardDetail
    const shown = route(world, 'GET', '/api/boards/board-1').json as BoardDetail
    assert.deepEqual([all.tickets.length, all.archivedCount], [2, 0])
    assert.deepEqual([shown.tickets.length, shown.archivedCount], [1, 1])
  })

  test('answers for slices left out', () => {
    const world = bareWorld()
    const json = (path: string) => route(world, 'GET', `/api${path}`).json
    assert.deepEqual(json('/tickets/ticket-1/activity'), [])
    assert.equal(json('/tickets/ticket-1/run'), null)
    assert.deepEqual((json('/overview?days=30') as Overview).agents, [])
    assert.equal((json('/system/setup') as SetupStatus).github.error, null)
    assert.deepEqual(json('/github'), { auth: 'gh' })
  })

  test('an unknown board, ticket, plan, column or pull request is a 404', () => {
    const paths = [
      '/boards/nope',
      '/boards/nope/plans',
      '/boards/nope/merge-run',
      '/tickets/nope/activity',
      '/tickets/nope/run',
      '/plans/nope',
      '/columns/nope/idle-tickets',
      '/boards/board-1/pull-requests/99',
    ]
    for (const path of paths) {
      const { status, json } = route(smallWorld(), 'GET', `/api${path}`)
      assert.equal(status, 404, path)
      assert.equal((json as ApiErrorBody).error.code, 'not_found')
    }
  })
})

describe('writes', () => {
  test('a handler is called and can change the world', () => {
    const world = smallWorld()
    let changed: string[] = []
    const handlers: Handlers = {
      'PATCH /boards/:id': ({ params, body, update }) => {
        const { name } = body as { name: string }
        changed = update((current) => renameBoard(current, params.id, name))
        return { status: 200, json: { name } }
      },
    }
    const result = route(world, 'PATCH', '/api/boards/board-2', { name: 'Renamed' }, handlers)
    assert.equal(result.status, 200)
    assert.deepEqual(result.json, { name: 'Renamed' })
    assert.deepEqual(changed, ['board-2'])
    assert.deepEqual(result.changedBoardIds, ['board-2'])
    assert.equal(result.world.boards[1].name, 'Renamed')
    assert.equal(world.boards[1].name, 'Second')
  })

  test('one without a handler answers 204 and warns', () => {
    const warn = mock.method(console, 'warn', () => {})
    const world = smallWorld()
    const result = route(world, 'POST', '/api/plans/plan-1/approve', {})
    assert.deepEqual([result.status, result.json], [204, undefined])
    assert.equal(result.world, world)
    assert.equal(warn.mock.callCount(), 1)
  })

  test("Jev's suggestion is the world's, or a 409 as without a TypeSafe key, unless a handler answers", () => {
    const warn = mock.method(console, 'warn', () => {})
    const suggestion: JevSuggestion = {
      model: 'opus',
      effort: 'high',
      confidence: 0.8,
      probabilities: { model: { opus: 0.8 }, effort: { high: 0.8 }, fullySpecified: 0.9 },
    }
    const world: DemoWorld = { ...smallWorld(), jevSuggestions: { 'board-1': suggestion } }
    const asked = (boardId: string, handlers?: Handlers) =>
      route(world, 'POST', `/api/boards/${boardId}/jev-suggestion`, { title: 'Fix' }, handlers)
    assert.deepEqual([asked('board-1').status, asked('board-1').json], [200, suggestion])
    const without = asked('board-2')
    assert.equal(without.status, 409)
    assert.equal((without.json as ApiErrorBody).error.code, 'jev_unavailable')
    const handled = asked('board-1', { 'POST /boards/:id/jev-suggestion': () => ({ status: 502 }) })
    assert.equal(handled.status, 502)
    assert.equal(warn.mock.callCount(), 0)
  })
})

describe('boardDetail', () => {
  test('works out ids, numbers, positions and counts', () => {
    const detail = boardDetail({
      epics: ['Launch'],
      tickets: [
        { column: 'Todo', number: 7, tags: ['bug'], epic: 'Launch' },
        { column: 'Todo', tags: ['bug', 'ui'], approval: 'pending' },
        { column: 'Review', parentId: 'ticket-1' },
        { column: 'Done', parentId: 'ticket-1', epic: 'Launch' },
        { column: 'Cancelled', epic: 'Launch' },
      ],
    })
    assert.deepEqual(
      detail.tickets.map(({ id, number, position }) => [id, number, position]),
      [
        ['ticket-1', 7, 0],
        ['ticket-2', 8, 1],
        ['ticket-3', 9, 0],
        ['ticket-4', 10, 0],
        ['ticket-5', 11, 0],
      ],
    )
    assert.deepEqual(
      detail.tags.map((tag) => tag.name),
      ['bug', 'ui'],
    )
    assert.deepEqual(detail.epics[0].progress, { done: 1, total: 2 })
    assert.deepEqual(detail.tickets[0].subtickets, { done: 1, total: 2 })
    const { ticketCount, waitingCount, reviewCount, backlogCount } = detail.board
    assert.deepEqual([ticketCount, waitingCount, reviewCount, backlogCount], [3, 1, 1, 0])
  })

  test('works them out again for a board that changed, and ids are the same each time', () => {
    const before = boardDetail({ tickets: [{ column: 'Todo' }, { column: 'Todo' }] })
    const [first, second] = before.tickets
    const after = boardDetail({ ...before, tickets: [{ ...first, column: 'Review' }, second] })
    assert.equal(after.board.reviewCount, 1)
    assert.deepEqual(
      after.tickets.map(({ id, number, position }) => [id, number, position]),
      [
        ['ticket-1', 1, 0],
        ['ticket-2', 2, 0],
      ],
    )
    resetIds()
    const again = boardDetail({ tickets: [{ column: 'Todo' }, { column: 'Todo' }] })
    assert.deepEqual(
      again.tickets.map(({ id, columnId }) => [id, columnId]),
      before.tickets.map(({ id, columnId }) => [id, columnId]),
    )
  })
})

describe('installMockApi', () => {
  function install(handlers?: Handlers) {
    const passedOn: string[] = []
    const win: MockWindow = {
      fetch: async (input) => {
        passedOn.push(String(input))
        return new Response('real')
      },
      EventSource: class extends EventTarget {
        readonly readyState = 2
        close() {}
      },
      location: { href: 'http://localhost:5173/demo-app.html' },
    }
    return { win, passedOn, api: installMockApi(win, { world: smallWorld(), handlers }) }
  }

  /** An open live updates connection and the boards it heard about. */
  async function listen(win: MockWindow) {
    const heard: string[] = []
    let opened = 0
    const source = new win.EventSource('/api/events')
    source.addEventListener('open', () => opened++)
    source.addEventListener('change', (event) => {
      assert.ok(event instanceof MessageEvent)
      heard.push(JSON.parse(event.data).boardId)
    })
    await Promise.resolve()
    assert.equal(opened, 1)
    return { source, heard }
  }

  test('answers /api/ and passes everything else on', async () => {
    const { win, passedOn, api } = install()
    const response = await win.fetch('/api/boards')
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), api.getWorld().boards)
    assert.equal(await (await win.fetch('/logo.svg')).text(), 'real')
    assert.deepEqual(passedOn, ['/logo.svg'])
    assert.equal((await win.fetch('/api/boards/nope')).status, 404)
  })

  test('a change of the world sends change events until the connection closes', async () => {
    const { win, api } = install()
    const { source, heard } = await listen(win)
    api.setWorld(renameBoard(api.getWorld(), 'board-1', 'One'))
    assert.deepEqual(heard.splice(0), ['board-1', 'board-2'])
    api.setWorld(renameBoard(api.getWorld(), 'board-1', 'Two'), ['board-1'])
    assert.deepEqual(heard.splice(0), ['board-1'])

    const comments = [commentEntry({ ticketId: 'ticket-1', body: 'New' })]
    const changed = api.update((world) => ({ ...world, activity: { ...world.activity, 'ticket-1': comments } }))
    assert.deepEqual(changed, ['board-1'])
    assert.deepEqual(heard.splice(0), ['board-1'])
    assert.deepEqual(
      api.update((world) => world),
      [],
    )

    source.close()
    api.setWorld(api.getWorld())
    assert.deepEqual(heard, [])
  })

  test('a handler gets the JSON sent, and its change reaches the app', async () => {
    const { win, api } = install({
      'PATCH /boards/:id': ({ params, body, update }) => {
        const { name } = body as { name: string }
        update((world) => renameBoard(world, params.id, name))
        return { status: 204 }
      },
    })
    const { heard } = await listen(win)
    const response = await win.fetch('/api/boards/board-2', { method: 'PATCH', body: JSON.stringify({ name: 'New' }) })
    assert.equal(response.status, 204)
    assert.equal(api.getWorld().boards[1].name, 'New')
    assert.deepEqual(heard, ['board-2'])
  })
})
