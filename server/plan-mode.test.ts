import { createPlanSchema, planProposalSchema } from '../shared/schemas.ts'
import assert from 'node:assert/strict'
import { beforeEach, describe, test } from 'node:test'
import type {
  ApiErrorBody,
  BoardDetail,
  Epic,
  Overview,
  Plan,
  PlanComment,
  PlanDetail,
  Tag,
  TokenUsage,
} from '../shared/domain.ts'
import {
  creationOrder,
  PLAN_STARTERS,
  planTitle,
  planWaves,
  proposalChanges,
  proposalProblems,
  withoutTickets,
} from '../shared/plans.ts'
import { localTimeZone } from '../shared/repeat.ts'
import type { PostPlanRevisionInput } from '../shared/schemas.ts'
import { sql } from './db.ts'
import { addTicket, boardId, call, notifications, useBoard } from './test-app.ts'

const AGENT = 'claude'
const WORKER = 'claude/opus/high'
const PERSON = 'me'

const errorCode = (response: { body: unknown }) => (response.body as ApiErrorBody).error.code

/** A proposal of two epics' worth of work: an API, a UI that waits for it, and docs as a sub-ticket of the UI. */
const proposal = (overrides: Partial<PostPlanRevisionInput['proposal']> = {}): PostPlanRevisionInput['proposal'] => ({
  epics: [
    { key: 'E1', title: 'Dark mode', description: 'All of it', color: 'violet' },
    { key: 'E2', title: 'Polish' },
  ],
  tags: [{ name: 'frontend', color: 'teal' }],
  tickets: [
    {
      key: 'T1',
      title: 'Theme tokens',
      description: '- [ ] Add tokens',
      priority: 'high',
      tags: ['frontend'],
      epic: 'E1',
    },
    {
      key: 'T2',
      title: 'Toggle',
      description: '- [ ] Add the toggle',
      tags: ['frontend', 'ui'],
      epic: 'E1',
      blockedBy: ['T1'],
      estimate: 'M',
      agentModel: 'sonnet',
      agentEffort: 'low',
    },
    { key: 'T3', title: 'Docs', epic: 'E2', parent: 'T2' },
  ],
  questions: ['Should it follow the system setting?'],
  ...overrides,
})

describe('plan mode', () => {
  beforeEach(async () => {
    const { body } = await call<{ id: string }>('POST', '/boards', {
      name: 'Plans',
      columns: ['Backlog', 'Todo', 'In progress', 'Review', 'Done', 'Cancelled'],
      reviewColumn: 'Review',
      doneColumn: 'Done',
    })
    useBoard(body.id)
  })

  const createPlan = async (input: Record<string, unknown> = {}) =>
    (
      await call<Plan>(
        'POST',
        `/boards/${boardId}/plans`,
        { title: 'Dark mode', goal: 'Add a dark theme', ...input },
        PERSON,
      )
    ).body
  const getPlan = async (plan: Pick<Plan, 'id'>, actor = PERSON) =>
    (await call<PlanDetail>('GET', `/plans/${plan.id}`, undefined, actor)).body
  const claimNext = () =>
    call<PlanDetail | ApiErrorBody>('POST', `/boards/${boardId}/plans/claim-next`, { agent: AGENT }, AGENT)
  const revise = (plan: Pick<Plan, 'id'>, input: Partial<PostPlanRevisionInput> = {}, actor = WORKER) =>
    call<PlanDetail | ApiErrorBody>(
      'POST',
      `/plans/${plan.id}/revisions`,
      { body: '# Plan\n\nFirst, tokens.\n\nThen the toggle.', proposal: proposal(), summary: 'First draft', ...input },
      actor,
    )
  const comment = (plan: Pick<Plan, 'id'>, input: Record<string, unknown>, actor = PERSON) =>
    call<PlanComment | ApiErrorBody>('POST', `/plans/${plan.id}/comments`, input, actor)
  const drafted = async () => {
    const plan = await createPlan()
    await claimNext()
    await revise(plan)
    return getPlan(plan)
  }

  test('a new plan waits for the agent, numbered per board, and changes nothing else on the board', async () => {
    const first = await createPlan({ granularity: 'fine', targetColumn: 'Todo', agentEffort: 'max' })
    assert.equal(first.number, 1)
    assert.equal(first.status, 'drafting')
    assert.equal(first.granularity, 'fine')
    assert.equal(first.revision, 0)
    assert.equal(first.counts, null)
    assert.equal(first.agentEffort, 'max')
    const { body: board } = await call<BoardDetail>('GET', `/boards/${boardId}`)
    assert.equal(first.targetColumnId, board.columns.find((c) => c.name === 'Todo')!.id)
    assert.equal((await createPlan({ title: 'Search' })).number, 2)

    assert.equal(board.tickets.length, 0)
    const { body: plans } = await call<Plan[]>('GET', `/boards/${boardId}/plans`)
    assert.deepEqual(
      plans.map((plan) => plan.number),
      [2, 1],
    )
    const { body: drafting } = await call<Plan[]>('GET', `/boards/${boardId}/plans?status=review`)
    assert.equal(drafting.length, 0)
    assert.equal((await call('POST', `/boards/${boardId}/plans`, { title: '' })).status, 400)
  })

  test("a title that is only a starter's beginning is filled in from the goal", async () => {
    const goal = '## What\n\n- [ ] A **column** for [archived](https://a.b/c) `tickets`\n\n## Why\n\nSpace'
    const plan = await createPlan({ title: 'New feature: ', goal })
    assert.equal(plan.title, 'New feature: A column for archived tickets')
    const { body: listed } = await call<Plan[]>('GET', `/boards/${boardId}/plans`)
    assert.equal(listed[0]!.title, plan.title)

    assert.equal(planTitle('New feature: Search', goal), 'New feature: Search')
    assert.equal(planTitle('Refactor', `${'word '.repeat(30)}`), `Refactor ${'word '.repeat(16).trim()}…`)
    // No title at all: the goal's first line is it, or a heading when there is nothing else.
    assert.equal(planTitle('', '## Why\n\nSearch is slow'), 'Search is slow')
    assert.equal(planTitle('', '## Faster search'), 'Faster search')
    assert.equal(planTitle('', ''), '')
    // Nothing filled in yet: the template's own lines are no title.
    for (const starter of PLAN_STARTERS) assert.equal(planTitle(starter.title, starter.goal), starter.title)
  })

  test('neither a long goal nor the number of tickets is capped', () => {
    assert.ok(createPlanSchema.safeParse({ title: 'Big', goal: 'x'.repeat(500_000) }).success)
    const tickets = Array.from({ length: 1000 }, (_, i) => ({
      key: `T${i}`,
      title: 'One',
      description: 'y'.repeat(100),
    }))
    assert.ok(planProposalSchema.safeParse({ tickets }).success)
  })

  test('the agent claims a plan, sends heartbeats, and posts a revision that waits for review', async () => {
    const plan = await createPlan()
    const claimed = await claimNext()
    assert.equal(claimed.status, 200)
    const detail = claimed.body as PlanDetail
    assert.equal(detail.id, plan.id)
    assert.equal(detail.run?.agent, AGENT)
    assert.equal(errorCode(await claimNext()), 'no_plan_available')

    const beat = await call<{ stopRequested: unknown }>(
      'POST',
      `/plans/${plan.id}/heartbeat`,
      { step: 'Read: app.ts' },
      WORKER,
    )
    assert.equal(beat.status, 200)
    assert.equal(beat.body.stopRequested, null)
    assert.equal((await getPlan(plan)).run?.step, 'Read: app.ts')
    // Someone else's run can't write it meanwhile.
    assert.equal(errorCode(await revise(plan, {}, 'codex/gpt/high')), 'plan_claimed')
    assert.equal(errorCode(await call('POST', `/plans/${plan.id}/heartbeat`, {}, 'codex/gpt/high')), 'plan_not_claimed')

    const response = await revise(plan)
    assert.equal(response.status, 201)
    const revised = response.body as PlanDetail
    assert.equal(revised.status, 'review')
    assert.equal(revised.revision, 1)
    assert.equal(revised.run, null)
    assert.deepEqual(revised.counts, { epics: 2, tags: 1, tickets: 3, questions: 1 })
    assert.equal(revised.revisions[0].author, WORKER)
    assert.equal(revised.revisions[0].summary, 'First draft')
    // Defaults are filled in.
    assert.deepEqual(revised.revisions[0].proposal.tickets[2], {
      key: 'T3',
      title: 'Docs',
      description: '',
      priority: 'none',
      tags: [],
      epic: 'E2',
      parent: 'T2',
      blockedBy: [],
      estimate: null,
      agentModel: null,
      agentEffort: null,
      repeat: null,
    })
    // It waits for a person now, not an agent.
    assert.equal(errorCode(await claimNext()), 'no_plan_available')
    assert.equal(errorCode(await call('POST', `/plans/${plan.id}/claim`, { agent: AGENT }, AGENT)), 'plan_not_waiting')
  })

  test('a proposal that does not hold up is turned down with what to fix', async () => {
    const plan = await createPlan()
    await claimNext()
    const bad = await revise(plan, {
      proposal: proposal({
        tickets: [
          { key: 'T1', title: 'A', blockedBy: ['T2'] },
          { key: 'T2', title: 'B', blockedBy: ['T1', 'T9', '#99'], epic: 'Nope' },
          { key: 'T1', title: 'Again' },
        ],
      }),
    })
    assert.equal(bad.status, 400)
    assert.equal(errorCode(bad), 'invalid_proposal')
    const problems = ((bad.body as ApiErrorBody).error.details as { problems: string[] }).problems
    assert.ok(problems.some((p) => p.includes('T1 is used twice')))
    assert.ok(problems.some((p) => p.includes('T9')))
    assert.ok(problems.some((p) => p.includes('#99')))
    assert.ok(problems.some((p) => p.includes('"Nope"')))
    assert.ok(problems.some((p) => p.includes('wait for each other')))
    // Nothing was kept, and the run still has the plan.
    assert.equal((await getPlan(plan)).revision, 0)
    assert.equal((await getPlan(plan)).run?.agent, AGENT)
  })

  test('comments stay drafts only their author sees until the feedback is sent, which wakes the agent', async () => {
    const plan = await drafted()
    const anchored = await comment(plan, {
      body: 'Tokens first is right, but name them',
      anchor: { startLine: 3, endLine: 3, quote: 'First, tokens.' },
      pending: true,
    })
    assert.equal(anchored.status, 201)
    const draft = anchored.body as PlanComment
    assert.equal(draft.pending, true)
    assert.equal(draft.revision, 1)
    assert.deepEqual(draft.anchor, { startLine: 3, endLine: 3, quote: 'First, tokens.' })
    await comment(plan, { body: 'Split this one', itemKey: 'T2', pending: true })

    // Only its author sees a draft, and it isn't feedback yet.
    assert.equal((await getPlan(plan, PERSON)).comments.length, 2)
    assert.equal((await getPlan(plan, WORKER)).comments.length, 0)
    assert.equal((await getPlan(plan)).feedback.length, 0)
    assert.equal(errorCode(await claimNext()), 'no_plan_available')

    // Anchors and items must exist in the revision.
    assert.equal((await comment(plan, { body: 'x', anchor: { startLine: 1, endLine: 50 } })).status, 400)
    assert.equal((await comment(plan, { body: 'x', itemKey: 'T42' })).status, 400)

    const sent = await call<PlanDetail>('POST', `/plans/${plan.id}/feedback`, { body: 'Mostly good' }, PERSON)
    assert.equal(sent.status, 200)
    assert.equal(sent.body.status, 'revising')
    assert.equal(sent.body.feedback.length, 3)
    assert.ok(sent.body.comments.every((c) => !c.pending))
    assert.equal(sent.body.openThreads, 3)
    assert.equal(errorCode(await call('POST', `/plans/${plan.id}/feedback`, {}, 'someone-else')), 'nothing_to_send')

    // The agent sees the feedback when it claims the plan, and answers it in its next revision.
    const claimed = (await claimNext()).body as PlanDetail
    assert.equal(claimed.feedback.length, 3)
    const [, split, overall] = claimed.feedback
    const next = (
      await revise(plan, {
        summary: 'Split T2',
        replies: [
          { comment: split.id, body: 'Split into T2 and T4', resolve: true },
          { comment: overall.id, body: 'Thanks' },
        ],
      })
    ).body as PlanDetail
    assert.equal(next.status, 'review')
    assert.equal(next.revision, 2)
    assert.equal(next.feedback.length, 0)
    assert.equal(next.openThreads, 2)
    const reply = next.comments.find((c) => c.parentId === split.id)!
    assert.equal(reply.author, WORKER)
    assert.equal(reply.revision, 1)
    assert.equal(next.comments.find((c) => c.id === split.id)!.resolved, true)

    // A person replying in a resolved thread opens it again.
    await comment(plan, { body: 'Not quite', parent: reply.id })
    assert.equal((await getPlan(plan)).comments.find((c) => c.id === split.id)!.resolved, false)
  })

  test('drafts can be edited and deleted by their author until sent; threads can be resolved', async () => {
    const plan = await drafted()
    const draft = (await comment(plan, { body: 'Typo', pending: true })).body as PlanComment
    assert.equal((await call('PATCH', `/plans/${plan.id}/comments/${draft.id}`, { body: 'Nope' }, 'other')).status, 404)
    const edited = await call<PlanComment>('PATCH', `/plans/${plan.id}/comments/${draft.id}`, { body: 'Fixed' }, PERSON)
    assert.equal(edited.body.body, 'Fixed')
    assert.equal((await call('DELETE', `/plans/${plan.id}/comments/${draft.id}`, undefined, PERSON)).status, 204)

    const sent = (await comment(plan, { body: 'Sent right away' })).body as PlanComment
    assert.equal(sent.pending, false)
    assert.equal(
      errorCode(await call('DELETE', `/plans/${plan.id}/comments/${sent.id}`, undefined, PERSON)),
      'comment_sent',
    )
    const resolved = await call<PlanComment>(
      'PATCH',
      `/plans/${plan.id}/comments/${sent.id}`,
      { resolved: true },
      PERSON,
    )
    assert.equal(resolved.body.resolved, true)
    assert.equal(resolved.body.resolvedBy, PERSON)
    assert.equal((await getPlan(plan)).openThreads, 0)
  })

  test('feedback sent while the agent works makes the plan go back to it after its revision', async () => {
    const plan = await createPlan()
    await claimNext()
    await comment(plan, { body: 'Also think about mobile', pending: true })
    await call('POST', `/plans/${plan.id}/feedback`, {}, PERSON)
    // Still drafting: the run is on it.
    assert.equal((await getPlan(plan)).status, 'drafting')
    const first = (await revise(plan)).body as PlanDetail
    assert.equal(first.status, 'revising')
    assert.equal(first.feedback.length, 1)
    assert.equal(first.feedback[0].body, 'Also think about mobile')
    assert.equal(((await claimNext()).body as PlanDetail).id, plan.id)
  })

  test('approving creates the tags, epics and tickets, with blockers, sub-tickets and the plan link', async () => {
    const existing = await addTicket({ title: 'Old work' })
    const { body: polish } = await call<Epic>('POST', `/boards/${boardId}/epics`, { title: 'polish', color: 'red' })
    const plan = await createPlan({ targetColumn: 'Backlog' })
    await claimNext()
    await revise(plan, {
      proposal: proposal({
        tickets: [
          ...proposal().tickets,
          { key: 'T4', title: 'After old work', blockedBy: [`#${existing.number}`, 'T1'], epic: 'Polish' },
        ],
      }),
    })
    const changed = await call('POST', `/plans/${plan.id}/approve`, { revision: 7 }, PERSON)
    assert.equal(errorCode(changed), 'plan_changed')

    const response = await call<PlanDetail>(
      'POST',
      `/plans/${plan.id}/approve`,
      { revision: 1, column: 'Todo' },
      PERSON,
    )
    assert.equal(response.status, 200)
    const applied = response.body
    assert.equal(applied.status, 'applied')
    assert.equal(applied.approvedBy, PERSON)
    assert.deepEqual(applied.progress, { done: 0, total: 4 })
    assert.deepEqual(
      applied.tickets.map((t) => t.key),
      ['T1', 'T2', 'T3', 'T4'],
    )

    const { body: board } = await call<BoardDetail>('GET', `/boards/${boardId}`)
    const todo = board.columns.find((c) => c.name === 'Todo')!
    const byKey = new Map(applied.tickets.map((t) => [t.key, board.tickets.find((x) => x.id === t.ticketId)!]))
    const [t1, t2, t3, t4] = ['T1', 'T2', 'T3', 'T4'].map((key) => byKey.get(key)!)
    assert.ok([t1, t2, t3, t4].every((t) => t.columnId === todo.id))
    // Epics: a new one, and the board's "polish" reused for both E2 and its title.
    const darkMode = board.epics.find((e) => e.title === 'Dark mode')!
    assert.equal(darkMode.color, 'violet')
    assert.equal(board.epics.length, 2)
    assert.equal(t1.epicId, darkMode.id)
    assert.equal(t3.epicId, polish.id)
    assert.equal(t4.epicId, polish.id)
    // Tags: the plan's color for its own, the name's for others.
    const tags = new Map(board.tags.map((tag: Tag) => [tag.name, tag]))
    assert.equal(tags.get('frontend')?.color, 'teal')
    assert.ok(tags.get('ui'))
    assert.deepEqual(t2.tagIds.sort(), [tags.get('frontend')!.id, tags.get('ui')!.id].sort())
    // Fields, sub-tickets and blockers.
    assert.equal(t1.priority, 'high')
    assert.equal(t2.agentModel, 'sonnet')
    assert.equal(t2.agentEffort, 'low')
    assert.equal(t3.parentId, t2.id)
    assert.match(t2.description, new RegExp(`Blocked by #${t1.number}\\n`))
    assert.match(t4.description, new RegExp(`Blocked by #${existing.number}, #${t1.number}`))
    assert.match(t1.description, new RegExp(`Part of plan \\[P1: Dark mode\\]\\(/b/${boardId}/plans/${plan.id}\\)`))
    assert.ok(!t1.description.includes('Blocked by'))

    // Closed now.
    assert.equal(errorCode(await call('POST', `/plans/${plan.id}/approve`, {}, PERSON)), 'plan_closed')
    assert.equal(errorCode(await comment(plan, { body: 'late' })), 'plan_closed')

    // Its progress follows its tickets.
    await call('POST', `/tickets/${t3.id}/move`, { column: 'Cancelled' })
    await call('POST', `/tickets/${t1.id}/move`, { column: 'Done', force: true })
    assert.deepEqual((await getPlan(plan)).progress, { done: 1, total: 3 })
  })

  const monthly = {
    schedule: { kind: 'cron' as const, expression: '0 9 1 * *' },
    timeZone: 'Europe/Berlin',
    end: { after: 6 },
  }

  test('approving a repeating ticket creates it with its schedule', async () => {
    const plan = await createPlan({ targetColumn: 'Todo' })
    await claimNext()
    const posted = await revise(plan, {
      proposal: proposal({
        tickets: [
          { key: 'T1', title: 'Update dependencies', repeat: monthly },
          { key: 'T2', title: 'Check links', repeat: { schedule: { kind: 'interval', every: 2, unit: 'weeks' } } },
          { key: 'T3', title: 'Once' },
        ],
      }),
    })
    assert.equal(posted.status, 201)
    const applied = (await call<PlanDetail>('POST', `/plans/${plan.id}/approve`, {}, PERSON)).body
    const { body: board } = await call<BoardDetail>('GET', `/boards/${boardId}`)
    const [t1, t2, t3] = applied.tickets.map((t) => board.tickets.find((x) => x.id === t.ticketId)!)
    assert.deepEqual(t1.repeat, { ...monthly, runs: 0, nextAt: null })
    assert.deepEqual(t2.repeat?.schedule, { kind: 'interval', every: 2, unit: 'weeks' })
    assert.equal(t2.repeat?.timeZone, localTimeZone())
    assert.equal(t2.repeat?.end, null)
    assert.equal(t3.repeat, null)
    const repeating = board.tags.find((tag) => tag.name === 'repeating')!
    assert.deepEqual(
      [t1, t2, t3].map((t) => t.tagIds.includes(repeating.id)),
      [true, true, false],
    )
  })

  test('a repeating ticket with an invalid schedule is turned down', async () => {
    const plan = await createPlan()
    await claimNext()
    for (const repeat of [
      { schedule: { kind: 'cron', expression: 'monthly' } },
      { schedule: { kind: 'interval', every: 0, unit: 'weeks' } },
      { ...monthly, timeZone: 'Mars/Olympus' },
      { ...monthly, end: { on: 'soon' } },
    ]) {
      const response = await revise(plan, {
        proposal: proposal({ tickets: [{ key: 'T1', title: 'A', repeat: repeat as never }] }),
      })
      assert.equal(response.status, 400, JSON.stringify(repeat))
    }
    assert.equal((await getPlan(plan)).revision, 0)
  })

  test('a repeating ticket with a parent or sub-tickets is turned down', async () => {
    const plan = await createPlan()
    await claimNext()
    for (const [tickets, problem] of [
      [
        [
          { key: 'T1', title: 'A' },
          { key: 'T2', title: 'B', parent: 'T1', repeat: monthly },
        ],
        /T2 repeats, so it can't be a sub-ticket/,
      ],
      [
        [
          { key: 'T1', title: 'A', repeat: monthly },
          { key: 'T2', title: 'B', parent: 'T1' },
        ],
        /T1 repeats, so it can't have sub-tickets.*T2/,
      ],
    ] as const) {
      const response = await revise(plan, { proposal: proposal({ tickets: [...tickets] }) })
      assert.equal(errorCode(response), 'invalid_proposal')
      const { problems } = (response.body as ApiErrorBody).error.details as { problems: string[] }
      assert.equal(problems.length, 1)
      assert.match(problems[0], problem)
    }
  })

  test('a revision stored before plans had repeating tickets can still be read and approved', async () => {
    const plan = await drafted()
    const stored = (await getPlan(plan)).revisions[0].proposal
    for (const ticket of stored.tickets) delete ticket.repeat
    sql.run('UPDATE plan_revisions SET proposal = ? WHERE plan_id = ?', JSON.stringify(stored), plan.id)
    assert.ok(!('repeat' in (await getPlan(plan)).revisions[0].proposal.tickets[0]))

    const response = await call<PlanDetail>('POST', `/plans/${plan.id}/approve`, {}, PERSON)
    assert.equal(response.status, 200)
    const { body: board } = await call<BoardDetail>('GET', `/boards/${boardId}`)
    assert.ok(board.tickets.every((ticket) => ticket.repeat === null))
  })

  test('approving can leave tickets out, dropping references to them and epics left empty', async () => {
    const plan = await drafted()
    assert.equal((await call('POST', `/plans/${plan.id}/approve`, { exclude: ['T9'] }, PERSON)).status, 400)
    const applied = (await call<PlanDetail>('POST', `/plans/${plan.id}/approve`, { exclude: ['T1', 'T3'] }, PERSON))
      .body
    assert.deepEqual(
      applied.tickets.map((t) => t.key),
      ['T2'],
    )
    const { body: board } = await call<BoardDetail>('GET', `/boards/${boardId}`)
    assert.deepEqual(
      board.epics.map((e) => e.title),
      ['Dark mode'],
    )
    const [ticket] = board.tickets
    assert.ok(!ticket.description.includes('Blocked by'))
    // Its tickets go to the board's first column when the plan doesn't say.
    assert.equal(ticket.columnId, board.columns[0].id)
  })

  test('a plan can be approved only with a revision and while no run writes another', async () => {
    const plan = await createPlan()
    assert.equal(errorCode(await call('POST', `/plans/${plan.id}/approve`, {}, PERSON)), 'plan_not_ready')
    await claimNext()
    await revise(plan)
    await call('POST', `/plans/${plan.id}/feedback`, { body: 'One more thing' }, PERSON)
    await claimNext()
    assert.equal(errorCode(await call('POST', `/plans/${plan.id}/approve`, {}, PERSON)), 'plan_busy')
    // Once the run lets go, the person may approve what is there rather than wait.
    await call('DELETE', `/plans/${plan.id}/claim`, undefined, WORKER)
    assert.equal((await call('POST', `/plans/${plan.id}/approve`, {}, PERSON)).status, 200)
  })

  test('failed runs back off, and after the last attempt the plan waits for a retry', async () => {
    const plan = await createPlan()
    await claimNext()
    const released = await call<Plan>(
      'DELETE',
      `/plans/${plan.id}/claim`,
      { error: 'claude exited with status 1' },
      WORKER,
    )
    assert.equal(released.body.failures, 1)
    assert.equal(released.body.lastError, 'claude exited with status 1')
    assert.equal(released.body.run, null)
    // It waits a little before the next run.
    assert.equal(errorCode(await claimNext()), 'no_plan_available')
    // Letting go without an error (e.g. out of usage) isn't a failure.
    await call('POST', `/plans/${plan.id}/retry`, undefined, PERSON)
    await claimNext()
    assert.equal((await call<Plan>('DELETE', `/plans/${plan.id}/claim`, {}, WORKER)).body.failures, 0)
    // At the limit, only a person gets it going again. (Claiming it directly skips the wait.)
    for (let i = 0; i < 3; i++) {
      await call('POST', `/plans/${plan.id}/claim`, { agent: AGENT }, AGENT)
      await call('DELETE', `/plans/${plan.id}/claim`, { error: `fail ${i}` }, WORKER)
    }
    const stuck = await getPlan(plan)
    assert.equal(stuck.failures, 3)
    assert.equal(stuck.lastError, 'fail 2')
    assert.equal(errorCode(await claimNext()), 'no_plan_available')
    assert.equal((await call<Plan>('POST', `/plans/${plan.id}/retry`, undefined, PERSON)).body.failures, 0)
    assert.equal(((await claimNext()).body as PlanDetail).id, plan.id)
    // Discarded at the limit and reopened, it is handed out again too.
    await call('DELETE', `/plans/${plan.id}/claim`, { error: 'fail 0' }, WORKER)
    for (let i = 1; i < 3; i++) {
      await call('POST', `/plans/${plan.id}/claim`, { agent: AGENT }, AGENT)
      await call('DELETE', `/plans/${plan.id}/claim`, { error: `fail ${i}` }, WORKER)
    }
    assert.equal((await getPlan(plan)).failures, 3)
    await call('POST', `/plans/${plan.id}/discard`, undefined, PERSON)
    const reopened = await call<Plan>('POST', `/plans/${plan.id}/reopen`, undefined, PERSON)
    assert.deepEqual([reopened.body.status, reopened.body.failures], ['drafting', 0])
    assert.equal(((await claimNext()).body as PlanDetail).id, plan.id)
  })

  test('a run can be asked to stop, and a discarded plan stops its run', async () => {
    const plan = await createPlan()
    assert.equal(errorCode(await call('POST', `/plans/${plan.id}/stop`, undefined, PERSON)), 'no_run')
    await claimNext()
    const stopped = await call<Plan>('POST', `/plans/${plan.id}/stop`, undefined, PERSON)
    assert.equal(stopped.body.run?.stopRequested?.by, PERSON)
    const beat = await call<{ stopRequested: { by: string } | null }>('POST', `/plans/${plan.id}/heartbeat`, {}, WORKER)
    assert.equal(beat.body.stopRequested?.by, PERSON)

    const discarded = await call<Plan>('POST', `/plans/${plan.id}/discard`, undefined, PERSON)
    assert.equal(discarded.body.status, 'discarded')
    assert.equal(discarded.body.run, null)
    assert.equal((await call('POST', `/plans/${plan.id}/heartbeat`, {}, WORKER)).status, 409)
    assert.equal(errorCode(await claimNext()), 'no_plan_available')
    // Reopened, it waits for its agent again, as it has no revision yet.
    assert.equal((await call<Plan>('POST', `/plans/${plan.id}/reopen`, undefined, PERSON)).body.status, 'drafting')
  })

  test('a stopped run leaves the plan to the person who stopped it', async () => {
    const plan = await createPlan()
    await claimNext()
    await call('POST', `/plans/${plan.id}/stop`, undefined, PERSON)
    await call('DELETE', `/plans/${plan.id}/claim`, {}, WORKER)
    const waiting = await getPlan(plan)
    assert.equal(waiting.status, 'drafting')
    assert.equal(waiting.failures, 3)
    assert.match(waiting.lastError ?? '', /me stopped the agent's run/)
    assert.equal(errorCode(await claimNext()), 'no_plan_available')
    await call('POST', `/plans/${plan.id}/retry`, undefined, PERSON)
    await claimNext()
    await revise(plan)

    // With a revision, it goes back to review, and the feedback sent meanwhile waits for the next revision.
    await call('POST', `/plans/${plan.id}/feedback`, { body: 'Smaller tickets' }, PERSON)
    await claimNext()
    await call('POST', `/plans/${plan.id}/stop`, undefined, PERSON)
    await call('DELETE', `/plans/${plan.id}/claim`, {}, WORKER)
    const review = await getPlan(plan)
    assert.equal(review.status, 'review')
    assert.equal(review.feedback.length, 1)
    assert.equal(errorCode(await claimNext()), 'no_plan_available')
    // Sending it on, with nothing new, takes it up again.
    assert.equal((await call<PlanDetail>('POST', `/plans/${plan.id}/feedback`, {}, PERSON)).body.status, 'revising')
  })

  test('plans can be edited, their runs counted, and deleted', async () => {
    const plan = await createPlan()
    const edited = await call<Plan>('PATCH', `/plans/${plan.id}`, {
      title: 'Themes',
      granularity: 'coarse',
      targetColumn: 'Todo',
    })
    assert.equal(edited.body.title, 'Themes')
    assert.equal(edited.body.granularity, 'coarse')

    const usage = await call<TokenUsage>('POST', `/plans/${plan.id}/usage`, {
      agent: WORKER,
      inputTokens: 100,
      outputTokens: 50,
      costUsd: 0.25,
    })
    assert.equal(usage.status, 201)
    assert.equal(usage.body.ticketId, null)
    assert.deepEqual((await getPlan(plan)).usage, { runs: 1, tokens: 150, costUsd: 0.25 })
    // The board counts it too.
    const { body: boardUsage } = await call<TokenUsage[]>('GET', `/boards/${boardId}/usage`)
    assert.equal(boardUsage.length, 1)

    assert.equal((await call('DELETE', `/plans/${plan.id}`)).status, 204)
    assert.equal((await call('GET', `/plans/${plan.id}`)).status, 404)
  })

  test('the overview lists plans while they wait for review', async () => {
    const listed = async () =>
      (await call<Overview>('GET', '/overview')).body.plans.filter((entry) => entry.boardId === boardId)
    await createPlan({ title: 'Still drafting' })
    assert.deepEqual(await listed(), [])
    await claimNext()

    const plan = await createPlan()
    await claimNext()
    await revise(plan)
    const [first] = (await getPlan(plan)).revisions
    assert.deepEqual(await listed(), [
      {
        id: plan.id,
        boardId,
        boardName: 'Plans',
        number: 2,
        title: 'Dark mode',
        agent: WORKER,
        since: first.createdAt,
        questions: 1,
      },
    ])

    // Once more, for the new revision only.
    await revise(plan, { proposal: proposal({ questions: [] }) })
    assert.deepEqual(
      (await listed()).map((entry) => [entry.id, entry.questions]),
      [[plan.id, 0]],
    )

    await call('POST', `/plans/${plan.id}/approve`, {}, PERSON)
    assert.deepEqual(await listed(), [])
  })

  test('a revision ready for review notifies the board', async () => {
    await call('PATCH', `/boards/${boardId}`, { notifyUrl: 'https://ntfy.sh/plans' })
    const before = notifications.length
    await drafted()
    const sent = notifications.slice(before)
    assert.equal(sent.length, 1)
    assert.equal(sent[0].kind, 'plan')
    assert.equal(sent[0].title, 'Plan P1 is ready for your review: Dark mode')
    assert.match(sent[0].message, /proposes 3 tickets and asks 1 question: First draft/)
  })

  test('deleting a ticket keeps the plan, without it', async () => {
    const plan = await drafted()
    const applied = (await call<PlanDetail>('POST', `/plans/${plan.id}/approve`, {}, PERSON)).body
    await call('DELETE', `/tickets/${applied.tickets[0].ticketId}`)
    const after = await getPlan(plan)
    assert.equal(after.tickets[0].ticketId, null)
    assert.equal(after.progress?.total, 2)
  })
})

describe('plan helpers', () => {
  const ticket = (key: string, over: Record<string, unknown> = {}) =>
    ({
      key,
      title: key,
      description: '',
      priority: 'none',
      tags: [],
      epic: null,
      parent: null,
      blockedBy: [],
      estimate: null,
      agentModel: null,
      agentEffort: null,
      ...over,
    }) as never

  test('waves: tickets wait for their blockers and their sub-tickets', () => {
    const tickets = [
      ticket('A'),
      ticket('B', { blockedBy: ['A'] }),
      ticket('C', { blockedBy: ['A', '#12'] }),
      ticket('D', { blockedBy: ['B', 'C'] }),
      ticket('E', { parent: 'D' }),
    ]
    // D waits for its sub-ticket E, which waits for nothing.
    assert.deepEqual(planWaves(tickets), [['A', 'E'], ['B', 'C'], ['D']])
  })

  test('a parent and its sub-ticket blocked by it wait for each other', () => {
    const problems = proposalProblems({
      epics: [],
      tags: [],
      questions: [],
      tickets: [ticket('P'), ticket('C', { parent: 'P', blockedBy: ['P'] })],
    })
    assert.equal(problems.length, 1)
    assert.match(problems[0], /wait for each other/)
  })

  test('epic titles differ by more than case, as the board needs them to', () => {
    const epic = (key: string, title: string) => ({ key, title, description: '', color: null })
    const problems = proposalProblems({
      epics: [epic('E1', 'Auth'), epic('E2', 'auth')],
      tags: [],
      questions: [],
      tickets: [],
    })
    assert.deepEqual(problems, ['Epic title "auth" is used twice'])
  })

  test('creation order puts parents first', () => {
    const order = creationOrder([ticket('C', { parent: 'B' }), ticket('B', { parent: 'A' }), ticket('A')])
    assert.deepEqual(
      order.map((t: { key: string }) => t.key),
      ['A', 'B', 'C'],
    )
  })

  test('leaving tickets out drops references to them', () => {
    const base = {
      epics: [
        { key: 'E1', title: 'One', description: '', color: null },
        { key: 'E2', title: 'Two', description: '', color: null },
      ],
      tags: [],
      questions: [],
      tickets: [ticket('A', { epic: 'E1' }), ticket('B', { blockedBy: ['A'], parent: 'A', epic: 'two' })],
    }
    const left = withoutTickets(base, ['A'])
    assert.deepEqual(left.tickets[0].blockedBy, [])
    assert.equal(left.tickets[0].parent, null)
    assert.deepEqual(
      left.epics.map((e) => e.key),
      ['E2'],
    )
  })

  test('changes between proposals', () => {
    const before = { epics: [], tags: [], questions: [], tickets: [ticket('A'), ticket('B')] }
    const after = { epics: [], tags: [], questions: [], tickets: [ticket('A', { title: 'New' }), ticket('C')] }
    assert.deepEqual(proposalChanges(before, after), {
      added: ['C'],
      removed: ['B'],
      changed: [{ key: 'A', fields: ['title'] }],
    })
  })

  test('changes between proposals include repeat, where left out is the same as null', () => {
    const proposed = (...tickets: never[]) => ({ epics: [], tags: [], questions: [], tickets })
    const schedule = { kind: 'interval', every: 1, unit: 'weeks' }
    const before = proposed(ticket('A'), ticket('B', { repeat: { schedule } }), ticket('C'))
    const after = proposed(
      ticket('A', { repeat: null }),
      ticket('B', { repeat: { schedule, end: null } }),
      ticket('C', { repeat: { schedule } }),
    )
    assert.deepEqual(proposalChanges(before, after).changed, [{ key: 'C', fields: ['repeat'] }])
  })
})
