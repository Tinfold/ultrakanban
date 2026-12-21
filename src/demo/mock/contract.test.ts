/**
 * The contract between the demo's mock API and the real server: both are asked the same questions, and every field the
 * server's answer has, the mock's has too, with the same JSON type (see README.md).
 *
 * The real app is the one the server tests run against (`server/test-app.ts`), seeded through its API; its GitHub and
 * Jev are fakes, and the agents' runs and the supervisor's reports are posted the way the agent loop posts them, so
 * nothing in these answers is left out for needing the real thing.
 *
 * Left out of the comparison, of what the app reads: only the ten in `ANSWERS` are compared.
 * - `/tickets/:id/run`, `/tickets/:id/attachments`: not one of the ten. What they hold is partly covered: a ticket's
 *   `run` in the board, an attachment's name and type in the activity.
 * - `/boards/:id/merge-plan`, `/boards/:id/merge-run`: not one of the ten; the server builds them by asking GitHub about
 *   each pull request.
 * - `/boards/:id/agent-suggestion`, `/boards/:id/disk-usage`, `/system/claude-usage`, `/system/update`: not one of the
 *   ten; each feeds a panel of its own.
 * - `/boards/:id/export`, `/boards/:id/pull-requests/…`, `/columns/:id/idle-tickets`, `/local-repository`, `/github`:
 *   not one of the ten, and the story has no data of its own for them.
 */
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import type { Plan, Ticket } from '../../../shared/domain.ts'
import { app, call, checkRuns, annotations, jev, mergeQueue, pullRequestStatuses } from '../../../server/test-app.ts'
import { storyWorld } from '../story/world.ts'
import { route } from './router.ts'
import type { DemoWorld } from './world.ts'

/** `null`, a JSON type, the shape of a list's elements (or `[]` for an empty one), or of an object's values. */
type Shape = string | Shape[] | { [key: string]: Shape }

/** Keys that are names rather than fields (`Record<string, …>` in the types): their values are compared like a list. */
const RECORDS = new Set(['models'])

/** Whether a shape says nothing: `null` matches any type, and an empty list has no elements to compare. */
const isBlank = (shape: Shape) => shape === 'null' || (Array.isArray(shape) && !shape.length)

const isObject = (shape: Shape): shape is Record<string, Shape> => typeof shape === 'object' && !Array.isArray(shape)

/**
 * The shape two elements of a list have in common: the fields both have, each with the type either gives it (a `null`
 * or an empty list in one says nothing). Types that differ are kept as both, so that they match neither.
 */
function merge(a: Shape, b: Shape): Shape {
  if (isBlank(a)) return b
  if (isBlank(b)) return a
  if (Array.isArray(a) && Array.isArray(b)) return [merge(a[0], b[0])]
  if (isObject(a) && isObject(b)) {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])]
    return Object.fromEntries(
      keys.flatMap((key) => {
        if (key in a && key in b) return [[key, merge(a[key], b[key])]]
        // The groups of activity entries by type (see `shapeOf`) are kept from either side.
        return key.startsWith('[') ? [[key, a[key] ?? b[key]]] : []
      }),
    )
  }
  return JSON.stringify(a) === JSON.stringify(b) ? a : `${JSON.stringify(a)} or ${JSON.stringify(b)}`
}

const mergeAll = (values: unknown[]): Shape => values.map((value) => shapeOf(value)).reduce(merge, 'null')

const isActivity = (value: unknown): value is { type: string } =>
  typeof value === 'object' && value !== null && 'type' in value && 'data' in value

/**
 * The keys of an object with the JSON type of each value, followed down into objects and lists. A list has the shape
 * all of its elements share, so a field one of them lacks is missing, and a `null` in the first one (a ticket without a
 * pull request, say) doesn't hide what the others have. Activity entries differ by type, so they're grouped by it.
 */
function shapeOf(json: unknown): Shape {
  if (json === null) return 'null'
  if (Array.isArray(json)) {
    if (!json.length) return []
    if (!json.every(isActivity)) return [mergeAll(json)]
    const types = [...new Set(json.map((entry) => entry.type))]
    return Object.fromEntries(types.map((type) => [`[${type}]`, mergeAll(json.filter((entry) => entry.type === type))]))
  }
  if (typeof json !== 'object') return typeof json
  return Object.fromEntries(
    Object.entries(json).map(([key, value]) => [
      key,
      RECORDS.has(key) && value && !Array.isArray(value) ? [mergeAll(Object.values(value))] : shapeOf(value),
    ]),
  )
}

interface Difference {
  path: string[]
  /** `missing` and `type` fail the test; `blank` is a field the mock never fills in, so nothing was compared. */
  kind: 'missing' | 'type' | 'blank'
}

function differences(real: Shape, mock: Shape, path: string[] = []): Difference[] {
  if (isBlank(real)) return []
  if (isBlank(mock)) return [{ path, kind: 'blank' }]
  if (Array.isArray(real) && Array.isArray(mock)) return differences(real[0], mock[0], [...path, '[]'])
  if (isObject(real) && isObject(mock)) {
    return Object.entries(real).flatMap(([key, value]): Difference[] => {
      if (key in mock) return differences(value, mock[key], [...path, key])
      // A type of activity the other side has no entry of isn't a missing field.
      return key.startsWith('[') ? [] : [{ path: [...path, key], kind: 'missing' }]
    })
  }
  return real === mock ? [] : [{ path, kind: 'type' }]
}

const pathName = (path: string[]) =>
  path
    .join('.')
    .replaceAll('.[', '[')
    .replace(/^\[\]\.?/, '')

/** Every path the real answer has and the mock's lacks, or has with another type. */
const missingFrom = (real: unknown, mock: unknown) =>
  differences(shapeOf(real), shapeOf(mock)).filter(({ kind }) => kind !== 'blank')

const DOMAIN = fileURLToPath(new URL('../../../shared/domain.ts', import.meta.url))
const program = ts.createProgram([DOMAIN], {
  strict: true,
  noEmit: true,
  target: ts.ScriptTarget.ES2023,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  allowImportingTsExtensions: true,
  types: [],
})
const checker = program.getTypeChecker()
const domain = checker.getExportsOfModule(checker.getSymbolAtLocation(program.getSourceFile(DOMAIN)!)!)

const membersOf = (type: ts.Type) => (type.isUnion() ? type.types : [type])

/**
 * Whether a type of `shared/domain.ts`, as an element of a list, has this path. The path starts with the list: `[]`,
 * or `[comment]` for activity entries of that type, which narrows the union to them.
 */
function knowsElement(element: ts.Type, [list, ...path]: string[]): boolean {
  const activity = list.slice(1, -1)
  if (!activity) return knows(element, path)
  return membersOf(element).some((member) => {
    const property = checker.getPropertyOfType(member, 'type')
    const literal = property && checker.getTypeOfSymbol(property)
    return literal?.isStringLiteral() && literal.value === activity && knows(member, path)
  })
}

function knows(type: ts.Type, path: string[]): boolean {
  const [segment, ...rest] = path
  if (segment === undefined) return true
  if (type.isUnion()) return type.types.some((member) => knows(member, path))
  if (segment.startsWith('[')) {
    const element = type.getNumberIndexType() ?? type.getStringIndexType()
    return !!element && knowsElement(element, path)
  }
  const property = checker.getPropertyOfType(type, segment)
  return !!property && knows(checker.getTypeOfSymbol(property), rest)
}

/** The paths the mock has and the real answer lacks, and those of them the answer's type doesn't have either. */
function extras(real: unknown, mock: unknown, typeName: string) {
  const symbol = domain.find((other) => other.name === typeName)
  assert.ok(symbol, `shared/domain.ts has no type ${typeName}`)
  const element = checker.getDeclaredTypeOfSymbol(symbol)
  const extra = differences(shapeOf(mock), shapeOf(real)).filter(({ kind }) => kind === 'missing')
  // Every answer is compared as a list of what it holds, so a path starts with that list.
  return { extra, unknown: extra.filter(({ path }) => !knowsElement(element, path)) }
}

interface Ids {
  boards: string[]
  tickets: string[]
  plans: string[]
}

/** The questions both are asked, the type of what's in the answer, and the paths that ask them. */
const ANSWERS: { name: string; type: string; paths: (ids: Ids) => string[] }[] = [
  { name: 'the boards list', type: 'BoardSummary', paths: () => ['/boards'] },
  { name: 'a board', type: 'BoardDetail', paths: ({ boards }) => boards.map((id) => `/boards/${id}`) },
  {
    name: 'a ticket’s activity',
    type: 'Activity',
    paths: ({ tickets }) => tickets.map((id) => `/tickets/${id}/activity`),
  },
  {
    name: 'a ticket’s run records',
    type: 'RunRecord',
    paths: ({ tickets }) => tickets.map((id) => `/tickets/${id}/runs`),
  },
  { name: 'a board’s plans', type: 'Plan', paths: ({ boards }) => boards.map((id) => `/boards/${id}/plans`) },
  { name: 'a plan', type: 'PlanDetail', paths: ({ plans }) => plans.map((id) => `/plans/${id}`) },
  { name: 'the overview', type: 'Overview', paths: () => ['/overview'] },
  { name: 'the overview’s activity', type: 'OverviewActivity', paths: () => ['/overview/activity'] },
  { name: 'the setup status', type: 'SetupStatus', paths: () => ['/system/setup'] },
  { name: 'the agent services', type: 'AgentServices', paths: () => ['/system/agents/services'] },
]

const AGENT = 'claude/opus/high'
const REPO = 'acme/lumen'
const pullRequestUrl = (number: number) => `https://github.com/${REPO}/pull/${number}`

/** A request that has to work, so a seed that stops working says so rather than leaving a gap in what is compared. */
async function send<T>(method: string, path: string, body?: unknown, actor = 'maya') {
  const response = await call<T>(method, path, body, actor)
  assert.ok(response.status < 300, `${method} ${path}: ${response.status} ${JSON.stringify(response.body)}`)
  return response.body
}

const tokens = { inputTokens: 1200, outputTokens: 3400, cacheReadTokens: 56_000, cacheWriteTokens: 7800 }

/** Posts what an agent's run leaves on a ticket: the tokens it used and its record. */
async function recordRun(ticket: Ticket) {
  await send('POST', `/tickets/${ticket.id}/usage`, {
    agent: AGENT,
    ...tokens,
    costUsd: 1.23,
    durationMs: 312_000,
    models: [{ model: 'claude-opus-5-5', ...tokens, costUsd: 1.23 }],
  })
  await send('POST', `/tickets/${ticket.id}/runs`, {
    agent: AGENT,
    outcome: 'finished',
    exitCode: 0,
    durationMs: 312_000,
    turns: 21,
    tokens: 68_400,
    costUsd: 1.23,
    message: 'Opened a pull request.',
    steps: [{ tool: 'Bash', summary: 'npm test' }],
    omittedSteps: { after: 1, count: 4 },
  })
}

/** A board with a bit of everything the ten answers can show. */
async function seed(): Promise<Ids> {
  const board = await send<{ id: string }>('POST', '/boards', {
    name: 'Lumen',
    description: 'The notes app',
    columns: ['Backlog', 'Todo', 'In Progress', 'Review', 'Done', 'Cancelled'],
    reviewColumn: 'Review',
    doneColumn: 'Done',
    githubRepo: REPO,
    agentEnabled: true,
    agentName: 'claude',
    agentModel: 'opus',
    agentEffort: 'high',
    agentConcurrency: 3,
    approvalSize: 'L',
    archiveDoneDays: 3,
    jevEnabled: true,
    jevMode: 'on',
    jevThreshold: 0.5,
    jevModels: ['opus', 'sonnet', 'haiku'],
  })
  const at = `/boards/${board.id}`
  await send('POST', `${at}/tags`, { name: 'feature' })
  await send('POST', `${at}/epics`, { title: 'Offline mode', description: 'Notes without a connection' })
  const ticket = (input: Record<string, unknown>) => send<Ticket>('POST', `${at}/tickets`, input)
  const claim = (id: string) =>
    send<Ticket>('POST', `/tickets/${id}/claim`, { agent: AGENT, moveTo: 'In Progress' }, AGENT)

  // Merged: a finished ticket, claimed with Jev routing, with a plan and a run behind it.
  const merged = await ticket({ title: 'Queue offline edits', column: 'Todo', tags: ['feature'], epic: 'Offline mode' })
  await send<Ticket>('POST', `${at}/tickets/claim-next`, { agent: AGENT, column: 'Todo', moveTo: 'In Progress' }, AGENT)
  await send('POST', `/tickets/${merged.id}/plan`, { agent: AGENT, estimate: 'M', plan: 'Queue them.' }, AGENT)
  await recordRun(merged)
  await send('POST', `/tickets/${merged.id}/review`, { agent: AGENT, pullRequest: pullRequestUrl(1) }, AGENT)
  pullRequestStatuses.set(pullRequestUrl(1), { state: 'merged', title: 'Queue offline edits' })
  await send('POST', `/tickets/${merged.id}/pull-request/sync`)

  // Being worked, with a plan, a checklist, comments, a screenshot, a sub-ticket and a live run.
  const working = await ticket({
    title: 'Offline badge',
    column: 'Todo',
    description: 'A badge.\n\n- [ ] draw it\n- [ ] show it',
    priority: 'high',
    tags: ['feature'],
    epic: 'Offline mode',
    dueDate: '2027-01-15',
    agentModel: 'opus',
    agentEffort: 'high',
  })
  await claim(working.id)
  await ticket({ title: 'Badge copy', column: 'Backlog', parent: working.id })
  await send('POST', `/tickets/${working.id}/plan`, { agent: AGENT, estimate: 'S', plan: 'A small badge.' }, AGENT)
  await send('POST', `/tickets/${working.id}/checklist/0`, { checked: true }, AGENT)
  await send('POST', `/tickets/${working.id}/comments`, { body: 'Keep it quiet.' })
  await send('POST', `/tickets/${working.id}/comments`, { body: 'Which colour?' }, AGENT)
  const form = new FormData()
  form.append('file', new File([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')], 'badge.png'))
  const uploaded = await app.request(`/api/tickets/${working.id}/attachments`, {
    method: 'POST',
    headers: { 'x-actor': AGENT },
    body: form,
  })
  assert.equal(uploaded.status, 201, 'attachment upload')
  await recordRun(working)
  await send(
    'POST',
    `/tickets/${working.id}/heartbeat`,
    { step: 'Editing the toolbar', tokens: 40_000, steps: [{ tool: 'Read', summary: 'src/app.ts' }] },
    AGENT,
  )

  // In review, with a failing check, waiting for auto-merge.
  const failing = await ticket({ title: 'Service worker', column: 'Todo', noAutoMerge: true })
  await claim(failing.id)
  pullRequestStatuses.set(pullRequestUrl(2), {
    state: 'open',
    title: 'Service worker',
    conflicts: false,
    headSha: 'red',
  })
  checkRuns.set(`${REPO}@red`, [
    {
      id: 7,
      name: 'e2e (chromium)',
      status: 'completed',
      conclusion: 'failure',
      detailsUrl: `https://github.com/${REPO}/actions/runs/7`,
      output: { title: '1 failed', summary: 'offline.spec.ts', annotationsCount: 1 },
    },
  ])
  annotations.set(7, [{ level: 'failure', title: null, message: 'Timed out', path: 'offline.spec.ts', line: 3 }])
  await send('POST', `/tickets/${failing.id}/review`, { agent: AGENT, pullRequest: pullRequestUrl(2) }, AGENT)
  await send('POST', `/tickets/${failing.id}/pull-request/sync`)
  await send('PATCH', at, { autoMerge: true })
  await mergeQueue.autoMerge(board.id)

  // Waiting for its plan to be approved.
  const held = await ticket({ title: 'Sync engine', column: 'Todo' })
  await claim(held.id)
  await send('POST', `/tickets/${held.id}/plan`, { agent: AGENT, estimate: 'L', plan: 'A big change.' }, AGENT)

  // A plan with two revisions, comments and replies, approved into tickets.
  const plan = await send<Plan>('POST', `${at}/plans`, {
    title: 'Offline mode',
    goal: 'Work without a connection',
    granularity: 'balanced',
    targetColumn: 'Todo',
    agentModel: 'opus',
    agentEffort: 'high',
  })
  const planAt = `/plans/${plan.id}`
  const proposal = {
    epics: [{ key: 'e1', title: 'Offline sync', description: 'Sync', color: 'teal' }],
    tags: [{ name: 'sync', color: 'blue' }],
    tickets: [
      {
        key: 't1',
        title: 'Store notes locally',
        description: 'IndexedDB',
        priority: 'high',
        tags: ['sync'],
        epic: 'e1',
        estimate: 'M',
        agentModel: 'opus',
        agentEffort: 'high',
      },
      { key: 't2', title: 'Sync them', blockedBy: ['t1'], estimate: 'S' },
      { key: 't3', title: 'Keep the schema', parent: 't1' },
    ],
    questions: ['Which conflicts should ask?'],
  }
  const revise = async (replies: unknown[] = []) => {
    await send('POST', `${planAt}/claim`, { agent: AGENT }, AGENT)
    await send(
      'POST',
      `${planAt}/revisions`,
      { agent: AGENT, body: '## Approach\n\nSmall steps.', proposal, summary: 'First pass', replies },
      AGENT,
    )
  }
  await revise()
  const line = await send<{ id: string }>('POST', `${planAt}/comments`, {
    body: 'Why IndexedDB?',
    anchor: { startLine: 1, endLine: 1, quote: '## Approach' },
  })
  await send('POST', `${planAt}/comments`, { body: 'Split this.', itemKey: 't1' })
  await send('POST', `${planAt}/feedback`, { body: 'Smaller, please.' })
  await revise([{ comment: line.id, body: 'It is what browsers have.', resolve: true }])
  await send('POST', `${planAt}/comments`, { body: 'Good.' })
  await send('POST', `${planAt}/usage`, { agent: AGENT, ...tokens, costUsd: 0.4 })
  await send('POST', `${planAt}/approve`, {})

  // What the supervisor reports: where it runs, the loops and the disk space.
  await send('POST', '/system/agents', {
    runsIn: 'machine',
    githubLogin: 'octocat',
    claudeAccount: 'maya@lumen.test',
    gitIdentity: 'Maya <maya@lumen.test>',
    apiKey: false,
  })
  await send('PUT', '/system/agents/services', { paused: false })
  await send('POST', '/system/agents/services/status', { running: [board.id], handledAt: '2026-01-01T12:00:00.000Z' })
  await send('POST', '/system/disk-usage', { boards: [{ boardId: board.id, repo: 100, worktrees: 200, state: 30 }] })
  await send('POST', '/overview/hidden-agents', { names: ['someone-else'] })

  const tickets = await send<Ticket[]>('GET', `${at}/tickets`)
  return { boards: [board.id], tickets: tickets.map(({ id }) => id), plans: [plan.id] }
}

/** The answers to these paths, those that are lists joined, so one question about many ids gives one list. */
const gather = async (paths: string[], get: (path: string) => Promise<unknown> | unknown) =>
  (await Promise.all(paths.map(async (path) => get(path)))).flat()

const fromMock = (world: DemoWorld) => (path: string) => {
  const response = route(world, 'GET', `/api${path}`)
  assert.equal(response.status, 200, `the mock answers ${response.status} to ${path}`)
  // As it goes over the wire, which drops `undefined`.
  return JSON.parse(JSON.stringify(response.json))
}

const mockIds = (world: DemoWorld): Ids => ({
  boards: world.boards.map(({ id }) => id),
  tickets: Object.values(world.boardDetails ?? {}).flatMap(({ tickets }) => tickets.map(({ id }) => id)),
  plans: Object.values(world.plans ?? {}).flatMap((plans) => plans.map(({ id }) => id)),
})

describe('the demo’s mock API answers like the real server', () => {
  const real = new Map<string, unknown[]>()

  before(async () => {
    process.env.TYPESAFE_API_KEY = 'ts_key'
    jev.answers = [
      {
        id: 'model',
        type: 'choice',
        choice: 'opus',
        probabilities: { opus: 0.9, sonnet: 0.08, haiku: 0.02 },
        confidence: 0.9,
      },
      {
        id: 'effort',
        type: 'score',
        score: 'high',
        probabilities: { low: 0.02, medium: 0.08, high: 0.9 },
        confidence: 0.9,
        legend: null,
      },
      { id: 'fully_specified', type: 'noul', probability: 0.9 },
    ]
    const ids = await seed()
    for (const { name, paths } of ANSWERS) {
      real.set(name, await gather(paths(ids), async (path) => send('GET', path)))
    }
  })
  after(() => void delete process.env.TYPESAFE_API_KEY)

  for (const moment of ['working', 'shipped'] as const) {
    for (const { name, type, paths } of ANSWERS) {
      test(`${name}, ${moment}`, async (t) => {
        const world = storyWorld(moment)
        const answer = real.get(name)!
        const mock = await gather(paths(mockIds(world)), fromMock(world))
        assert.ok(answer.length && mock.length, 'both have something to compare')

        const lacking = missingFrom(answer, mock).map(({ path, kind }) => `${pathName(path)} (${kind})`)
        assert.deepEqual(lacking, [], `the mock lacks what the server's answer to ${name} has`)

        const { extra, unknown } = extras(answer, mock, type)
        if (extra.length) t.diagnostic(`only the mock has: ${extra.map(({ path }) => pathName(path)).join(', ')}`)
        assert.deepEqual(
          unknown.map(({ path }) => pathName(path)),
          [],
          `the mock has fields ${type} doesn't`,
        )
        const blank = differences(shapeOf(answer), shapeOf(mock)).filter(({ kind }) => kind === 'blank')
        if (blank.length)
          t.diagnostic(`never filled in by the story: ${blank.map(({ path }) => pathName(path)).join(', ')}`)
      })
    }
  }

  test('the shape comparison names what is missing or has another type', () => {
    const answer = [{ a: 1, b: { c: 'x' }, d: null, e: [{ f: true }] }]
    const paths = (mock: unknown) => missingFrom(answer, mock).map(({ path, kind }) => `${pathName(path)} ${kind}`)
    assert.deepEqual(paths([{ a: 2, b: { c: 'y' }, d: 3, e: [], g: 1 }]), [])
    assert.deepEqual(paths([{ a: '2', b: {}, e: [{}] }]), ['a type', 'b.c missing', 'd missing', 'e[].f missing'])
    // Every element of a list has to have the field, and the first one's `null` doesn't hide the others' type.
    assert.deepEqual(missingFrom([{ a: null }, { a: 1 }], [{ a: 'x' }]).length, 1)
    assert.deepEqual(missingFrom([{ a: 1 }], [{ a: 1 }, {}]).length, 1)
  })
})
