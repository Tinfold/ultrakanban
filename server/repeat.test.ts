import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, mock, test } from 'node:test'
import type {
  Activity,
  AgentSuggestion,
  BoardDetail,
  Overview,
  Repeat,
  RepeatSchedule,
  Tag,
  Ticket,
} from '../shared/domain.ts'
import { parseChecklist, uncheckAll } from '../shared/checklist.ts'
import { cronProblem, isTimeZone, localTimeZone, nextRepeat, nextRun } from '../shared/repeat.ts'
import { sql } from './db.ts'
import { sendDueTicketsBack, startRepeats } from './repeats.ts'
import { addTicket, boardId, call, pullRequestStatuses, useBoard } from './test-app.ts'

const next = (schedule: RepeatSchedule, from: string, timeZone = 'UTC') =>
  nextRun(schedule, timeZone, new Date(from))?.toISOString() ?? null
const every = (every: number, unit: 'minutes' | 'hours' | 'days' | 'weeks' | 'months'): RepeatSchedule => ({
  kind: 'interval',
  every,
  unit,
})
const cron = (expression: string): RepeatSchedule => ({ kind: 'cron', expression })

describe('the next run of a schedule', () => {
  test('is the interval after the starting point', () => {
    const from = '2026-03-10T08:30:15.250Z'
    assert.equal(next(every(5, 'minutes'), from), '2026-03-10T08:35:15.250Z')
    assert.equal(next(every(36, 'hours'), from), '2026-03-11T20:30:15.250Z')
    assert.equal(next(every(2, 'days'), from), '2026-03-12T08:30:15.250Z')
    assert.equal(next(every(2, 'weeks'), from), '2026-03-24T08:30:15.250Z')
    assert.equal(next(every(1, 'months'), from), '2026-04-10T08:30:15.250Z')
  })

  test("clamps months to the month's last day", () => {
    assert.equal(next(every(1, 'months'), '2026-01-31T12:00:00Z'), '2026-02-28T12:00:00.000Z')
    assert.equal(next(every(1, 'months'), '2028-01-31T12:00:00Z'), '2028-02-29T12:00:00.000Z')
    assert.equal(next(every(3, 'months'), '2026-11-30T12:00:00Z'), '2027-02-28T12:00:00.000Z')
    assert.equal(next(every(12, 'months'), '2028-02-29T12:00:00Z'), '2029-02-28T12:00:00.000Z')
  })

  test('counts months in the time zone, keeping the time of day', () => {
    // 1 February in Auckland, still 31 January in UTC.
    assert.equal(next(every(1, 'months'), '2026-01-31T12:00:00Z', 'Pacific/Auckland'), '2026-02-28T12:00:00.000Z')
    // 10:00 in Berlin before and after the clocks go forward.
    assert.equal(next(every(1, 'months'), '2026-03-10T09:00:00Z', 'Europe/Berlin'), '2026-04-10T08:00:00.000Z')
    // 2:30 doesn't exist on 29 March and happens twice on 25 October.
    assert.equal(next(every(2, 'months'), '2026-01-29T01:30:00Z', 'Europe/Berlin'), '2026-03-29T01:30:00.000Z')
    assert.equal(next(every(1, 'months'), '2026-09-25T00:30:00Z', 'Europe/Berlin'), '2026-10-25T00:30:00.000Z')
  })

  test('is the first match of a cron expression after the starting point, in its time zone', () => {
    const mondays = cron('0 9 * * 1')
    assert.equal(next(mondays, '2026-06-03T12:00:00Z', 'America/New_York'), '2026-06-08T13:00:00.000Z')
    assert.equal(next(mondays, '2026-06-03T12:00:00Z', 'Asia/Tokyo'), '2026-06-08T00:00:00.000Z')
    assert.equal(next(mondays, '2026-06-08T08:59:59.900Z'), '2026-06-08T09:00:00.000Z')
    assert.equal(next(mondays, '2026-06-08T09:00:00.000Z'), '2026-06-15T09:00:00.000Z')
  })

  test('keeps a cron time across daylight saving changes', () => {
    const daily = cron('0 9 * * *')
    assert.equal(next(daily, '2026-03-28T07:00:00Z', 'Europe/Berlin'), '2026-03-28T08:00:00.000Z')
    assert.equal(next(daily, '2026-03-28T08:00:00Z', 'Europe/Berlin'), '2026-03-29T07:00:00.000Z')
    assert.equal(next(daily, '2026-10-24T07:00:00Z', 'Europe/Berlin'), '2026-10-25T08:00:00.000Z')
    // A time the clocks skip runs right after, and one they show twice runs once.
    assert.equal(next(cron('30 2 * * *'), '2026-03-28T12:00:00Z', 'Europe/Berlin'), '2026-03-29T01:00:00.000Z')
    assert.equal(next(cron('30 2 * * *'), '2026-10-25T00:30:00Z', 'Europe/Berlin'), '2026-10-26T01:30:00.000Z')
  })

  test('is none once the repeat has ended', () => {
    const repeat = { schedule: cron('0 23 * * *'), timeZone: 'America/New_York', runs: 3 }
    const at = (end: Repeat['end']) => nextRepeat({ ...repeat, end }, new Date('2026-06-01T12:00:00Z'))?.toISOString()
    assert.equal(at(null), '2026-06-02T03:00:00.000Z')
    assert.equal(at({ after: 4 }), '2026-06-02T03:00:00.000Z')
    assert.equal(at({ after: 3 }), undefined)
    // 23:00 on 1 June in New York is 2 June in UTC.
    assert.equal(at({ on: '2026-06-01' }), '2026-06-02T03:00:00.000Z')
    assert.equal(at({ on: '2026-05-31' }), undefined)
  })

  test('needs a valid cron expression and time zone', () => {
    assert.equal(cronProblem('0 9 * * 1-5'), null)
    assert.equal(cronProblem('0 0 29 2 *'), null)
    assert.match(cronProblem('0 0 9 * * 1')!, /five fields/)
    assert.match(cronProblem('@daily')!, /five fields/)
    assert.match(cronProblem('61 9 * * *')!, /Invalid value for minute: 61/)
    assert.match(cronProblem('0 0 30 2 *')!, /never matches/)
    assert.deepEqual(['Europe/Berlin', 'UTC', 'Mars/Olympus', '+01:00', ''].map(isTimeZone), [
      true,
      true,
      false,
      false,
      false,
    ])
  })
})

test('unchecks every checklist item but those in fenced code', () => {
  const markdown = '- [x] a\n  * [X] b\n- [ ] c\n```\n- [x] code\n```\n1 [x] text'
  assert.equal(uncheckAll(markdown), '- [ ] a\n  * [ ] b\n- [ ] c\n```\n- [x] code\n```\n1 [x] text')
})

const AGENT = 'claude/opus/high'
const daily = { schedule: every(1, 'days'), timeZone: 'UTC' }

describe('repeating tickets', () => {
  /** Sets the time the server thinks it is. */
  const setTime = (at: string) => mock.timers.setTime(Date.parse(at))
  /** Runs the timer's round at `at`. */
  const tick = (at: string) => {
    setTime(at)
    sendDueTicketsBack()
  }
  const get = async (id: string) => (await call<Ticket>('GET', `/tickets/${id}`)).body
  const patch = (id: string, body: object) => call<Ticket & { error?: any }>('PATCH', `/tickets/${id}`, body)
  const move = (id: string, column: string, force = false) =>
    call<Ticket>('POST', `/tickets/${id}/move`, { column, force })
  const activity = async (id: string, type?: Activity['type']) =>
    (await call<Activity[]>('GET', `/tickets/${id}/activity${type ? `?type=${type}` : ''}`)).body
  const detail = async () => (await call<BoardDetail>('GET', `/boards/${boardId}?archived=true`)).body
  const columnOf = async (id: string) => {
    const [ticket, { columns }] = await Promise.all([get(id), detail()])
    return columns.find((column) => column.id === ticket.columnId)!.name
  }
  const tagNames = async (id: string) => {
    const [ticket, { tags }] = await Promise.all([get(id), detail()])
    return ticket.tagIds.map((tagId) => tags.find((tag) => tag.id === tagId)!.name).sort()
  }
  /** A repeating ticket in the done column. */
  const finished = async (repeat: object = daily, input: object = {}) => {
    const { id } = await addTicket({ title: 'Update dependencies', column: 'Todo', repeat, ...input })
    await move(id, 'Done')
    return id
  }

  afterEach(() => mock.timers.reset())
  beforeEach(async () => {
    mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-06-01T10:00:00Z') })
    const { body } = await call<{ id: string }>('POST', '/boards', {
      name: 'Repeats',
      columns: ['Backlog', 'Todo', 'In progress', 'In review', 'Done', 'Cancelled'],
    })
    useBoard(body.id)
    await call('PATCH', `/boards/${boardId}`, { reviewColumn: 'In review', doneColumn: 'Done' })
  })

  test('are set on create and patch, with the time zone defaulting to the server’s', async () => {
    const ticket = await addTicket({ title: 'A', column: 'Todo', repeat: { schedule: every(2, 'weeks') } })
    assert.deepEqual(ticket.repeat, {
      schedule: every(2, 'weeks'),
      timeZone: localTimeZone(),
      end: null,
      runs: 0,
      nextAt: null,
    })
    const weekdays = { schedule: cron(' 0  9 * * 1-5 '), timeZone: 'Europe/Berlin', end: { after: 5 } }
    const { body } = await patch(ticket.id, { repeat: weekdays })
    assert.deepEqual(body.repeat, { ...weekdays, schedule: cron('0 9 * * 1-5'), runs: 0, nextAt: null })
    assert.equal(body.version, ticket.version + 1)
    assert.equal((await patch(ticket.id, { repeat: weekdays })).body.version, body.version, 'the same setting again')
    assert.equal((await patch(ticket.id, { repeat: null })).body.repeat, null)
    assert.equal((await addTicket({ title: 'B' })).repeat, null)
  })

  test('turn down invalid schedules', async () => {
    const { id } = await addTicket({ title: 'A' })
    for (const [repeat, message] of [
      [{ schedule: cron('0 9 * *') }, /five fields/],
      [{ schedule: cron('0 0 30 2 *') }, /never matches/],
      [{ schedule: cron('0 25 * * *') }, /Invalid value for hour/],
      [{ ...daily, timeZone: 'Mars/Olympus' }, /Unknown time zone "Mars\/Olympus"/],
      [{ ...daily, end: { after: 0 } }, /repeat\.end\.after.*>=1/],
      [{ ...daily, end: { after: 2, on: '2026-07-01' } }, /Must be/],
      [{ ...daily, end: { on: 'July' } }, /Invalid ISO date/],
      [{ schedule: every(0, 'days') }, /./],
      [{ schedule: every(366, 'days') }, /./],
      [{ schedule: every(1.5, 'days') }, /./],
    ] as const) {
      const { status, body } = await patch(id, { repeat })
      assert.equal(status, 400, JSON.stringify(repeat))
      assert.match(JSON.stringify(body.error.details).replaceAll('\\"', '"'), message)
    }
    assert.equal((await get(id)).repeat, null)
  })

  test('go back to Todo when their time comes, not before', async () => {
    const id = await finished()
    assert.equal((await get(id)).repeat!.nextAt, '2026-06-02T10:00:00.000Z')
    tick('2026-06-02T09:59:59Z')
    assert.equal(await columnOf(id), 'Done')
    tick('2026-06-02T10:00:00Z')
    assert.equal(await columnOf(id), 'Todo')
    const { repeat } = await get(id)
    assert.deepEqual([repeat!.runs, repeat!.nextAt], [1, null])
    const [entry, ...others] = await activity(id, 'repeated')
    assert.deepEqual([entry.actor, entry.data, others.length], ['schedule', { run: 1 }, 0])
  })

  test('keep their next run when they are reordered in the done column', async () => {
    const id = await finished()
    await addTicket({ title: 'Other', column: 'Done', force: true })
    setTime('2026-06-01T20:00:00Z')
    const { body } = await call<Ticket>('POST', `/tickets/${id}/move`, { column: 'Done', position: 1 })
    assert.equal(body.position, 1)
    assert.equal(body.repeat!.nextAt, '2026-06-02T10:00:00.000Z')
  })

  test('skip cron times that pass while they are worked or in review', async () => {
    const mondays = { schedule: cron('0 9 * * 1'), timeZone: 'America/New_York' }
    const { id } = await addTicket({ title: 'Research', column: 'In review', repeat: mondays })
    tick('2026-06-08T14:00:00Z')
    assert.equal(await columnOf(id), 'In review')
    await move(id, 'Done')
    assert.equal((await get(id)).repeat!.nextAt, '2026-06-15T13:00:00.000Z')
    tick('2026-06-15T12:59:00Z')
    assert.equal(await columnOf(id), 'Done')
    tick('2026-06-15T13:00:30Z')
    assert.equal(await columnOf(id), 'Todo')
  })

  test('end after a number of repeats, keeping the setting and the tag', async () => {
    const id = await finished({ ...daily, end: { after: 2 } })
    for (const day of ['02', '03']) {
      tick(`2026-06-${day}T12:00:00Z`)
      assert.equal(await columnOf(id), 'Todo')
      await move(id, 'Done')
    }
    tick('2026-07-01T00:00:00Z')
    const ticket = await get(id)
    assert.equal(await columnOf(id), 'Done')
    assert.deepEqual(ticket.repeat, { ...daily, end: { after: 2 }, runs: 2, nextAt: null })
    assert.deepEqual(await tagNames(id), ['repeating'])
    // Sending it back by hand still works.
    const { status, body } = await call<Ticket>('POST', `/tickets/${id}/repeat`)
    assert.deepEqual([status, body.repeat!.runs], [200, 3])
  })

  test('end on a date', async () => {
    const id = await finished({ ...daily, end: { on: '2026-06-02' } })
    tick('2026-06-02T12:00:00Z')
    assert.equal(await columnOf(id), 'Todo')
    await move(id, 'Done')
    assert.equal((await get(id)).repeat!.nextAt, null)
    tick('2026-06-10T12:00:00Z')
    assert.equal(await columnOf(id), 'Done')
  })

  test('count from when repeat was turned on or rescheduled, not from when a ticket was finished long ago', async () => {
    const { id } = await addTicket({ title: 'Old', column: 'Todo' })
    await move(id, 'Done', true)
    setTime('2026-09-01T08:00:00Z')
    assert.equal((await patch(id, { repeat: daily })).body.repeat!.nextAt, '2026-09-02T08:00:00.000Z')
    setTime('2026-09-01T12:00:00Z')
    const nextAt = async (repeat: object) => (await patch(id, { repeat })).body.repeat!.nextAt
    assert.equal(await nextAt({ ...daily, end: { after: 9 } }), '2026-09-02T08:00:00.000Z', 'only a new end')
    assert.equal(await nextAt({ ...daily, timeZone: 'Asia/Tokyo' }), '2026-09-02T12:00:00.000Z', 'a new time zone')
    setTime('2026-09-01T13:00:00Z')
    assert.equal(await nextAt({ schedule: every(2, 'days'), timeZone: 'Asia/Tokyo' }), '2026-09-03T13:00:00.000Z')
  })

  test('start counting runs from 0 when repeat is turned off and on again', async () => {
    const id = await finished()
    tick('2026-06-02T12:00:00Z')
    assert.equal((await patch(id, { repeat: { ...daily, end: { after: 4 } } })).body.repeat!.runs, 1)
    await patch(id, { repeat: null })
    assert.equal((await patch(id, { repeat: daily })).body.repeat!.runs, 0)
  })

  test('go back when archived', async () => {
    const id = await finished()
    const { columns } = await detail()
    await call('POST', `/columns/${columns.find((column) => column.name === 'Done')!.id}/archive`)
    assert.equal((await get(id)).archived, true)
    tick('2026-06-02T12:00:00Z')
    assert.equal(await columnOf(id), 'Todo')
    assert.equal((await get(id)).archived, false)
  })

  test('stay while their pull request is open or a draft, and in other columns', async () => {
    const url = 'https://github.com/acme/repeat/pull/1'
    const { id } = await addTicket({ title: 'A', column: 'Todo', repeat: daily, pullRequest: url })
    for (const state of ['open', 'draft'] as const) {
      pullRequestStatuses.set(url, { state, title: 'PR' })
      await call('POST', `/tickets/${id}/pull-request/sync`)
      await move(id, 'Done', true)
      tick('2026-06-05T12:00:00Z')
      assert.equal(await columnOf(id), 'Done', state)
      const { status, body } = await call<any>('POST', `/tickets/${id}/repeat`)
      assert.deepEqual([status, body.error.code], [409, 'pull_request_open'])
    }
    pullRequestStatuses.set(url, { state: 'merged', title: 'PR' })
    await call('POST', `/tickets/${id}/pull-request/sync`)
    sendDueTicketsBack()
    assert.equal(await columnOf(id), 'Todo')

    await move(id, 'Cancelled')
    assert.equal((await get(id)).repeat!.nextAt, null)
    tick('2027-01-01T00:00:00Z')
    assert.equal(await columnOf(id), 'Cancelled')
  })

  test('are looked for at once and then every minute once the server starts', async () => {
    const id = await finished()
    mock.timers.reset()
    mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.parse('2026-06-02T10:00:00Z') })
    startRepeats()
    assert.equal(await columnOf(id), 'Todo')
    await move(id, 'Done')
    mock.timers.setTime(Date.parse('2026-06-03T10:00:00Z'))
    mock.timers.tick(60_000)
    assert.equal(await columnOf(id), 'Todo')
  })

  test('go back once after the server was off for several runs', async () => {
    const id = await finished()
    tick('2026-06-20T12:00:00Z')
    sendDueTicketsBack()
    assert.equal((await activity(id, 'repeated')).length, 1)
    await move(id, 'Done')
    sendDueTicketsBack()
    assert.equal(await columnOf(id), 'Done')
    assert.equal((await get(id)).repeat!.nextAt, '2026-06-21T12:00:00.000Z')
  })

  test('go back without the last run’s state, but with its history', async () => {
    const url = 'https://github.com/acme/repeat/pull/2'
    pullRequestStatuses.set(url, { state: 'open', title: 'PR' })
    const { id } = await addTicket({
      title: 'A',
      column: 'Todo',
      repeat: daily,
      priority: 'high',
      tags: ['chore'],
      description: 'Do it\n- [x] one\n- [ ] two\n```\n- [x] code\n```',
    })
    await call('POST', `/tickets/${id}/claim`, { agent: AGENT, moveTo: 'In progress' })
    await call('POST', `/tickets/${id}/plan`, { agent: AGENT, estimate: 'S', plan: 'Plan' })
    await call('POST', `/tickets/${id}/review`, { agent: AGENT, pullRequest: url, comment: 'Done' })
    pullRequestStatuses.set(url, { state: 'merged', title: 'PR' })
    await call('POST', `/tickets/${id}/pull-request/sync`)
    const before = await get(id)
    assert.equal(await columnOf(id), 'Done')
    sql.run("UPDATE tickets SET approval = 'approved' WHERE id = ?", id)

    tick('2026-06-02T12:00:00Z')
    const after = await get(id)
    assert.equal(await columnOf(id), 'Todo')
    assert.deepEqual([after.assignee, after.pullRequest, after.estimate, after.approval], [null, null, null, null])
    assert.deepEqual(
      parseChecklist(after.description).map((item) => item.checked),
      [false, false],
    )
    assert.match(after.description, /```\n- \[x\] code\n```/)
    assert.deepEqual([after.priority, after.title, after.commentCount], ['high', 'A', 1])
    assert.deepEqual(await tagNames(id), ['chore', 'repeating'])
    assert.ok(after.version > before.version)
    const unlinked = (await activity(id, 'pull_request')).at(-1)!
    assert.deepEqual([unlinked.actor, unlinked.data], ['schedule', { url, event: 'unlinked' }])
  })

  test('can be claimed again, without waiting for an answer to the last run', async () => {
    const { id } = await addTicket({ title: 'A', column: 'Todo', repeat: daily })
    const claim = { agent: AGENT, column: 'Todo', moveTo: 'In progress' }
    await call('POST', `/boards/${boardId}/tickets/claim-next`, claim)
    await call('POST', `/tickets/${id}/comments`, { body: 'Nothing to update' }, AGENT)
    assert.ok((await get(id)).waitingSince)
    await move(id, 'Done')
    tick('2026-06-02T12:00:00Z')
    const { body } = await call<Ticket>('POST', `/boards/${boardId}/tickets/claim-next`, claim)
    assert.deepEqual([body.id, body.assignee, body.waitingSince], [id, AGENT, null])
    // A comment of this run counts again.
    await call('POST', `/tickets/${id}/comments`, { body: 'Which registry?' }, AGENT)
    assert.ok((await get(id)).waitingSince)
  })

  test('go to the first column of a board without a Todo column', async () => {
    const { body: board } = await call<{ id: string }>('POST', '/boards', { name: 'B', columns: ['Next', 'Done'] })
    useBoard(board.id)
    await call('PATCH', `/boards/${boardId}`, { doneColumn: 'Done' })
    const { id } = await addTicket({ title: 'A', column: 'Next', repeat: daily })
    await move(id, 'Done')
    tick('2026-06-02T12:00:00Z')
    assert.equal(await columnOf(id), 'Next')
  })

  test('that fail to go back don’t hold up the others', async (t) => {
    const warn = t.mock.method(console, 'warn', () => {})
    const good = await finished()
    const broken = await finished()
    const { body: board } = await call<{ id: string }>('POST', '/boards', { name: 'B', columns: ['Done'] })
    // A board with no column to send its ticket back to; its ticket comes first.
    sql.run(
      'UPDATE boards SET done_column_id = (SELECT id FROM columns WHERE board_id = ?) WHERE id = ?',
      board.id,
      board.id,
    )
    sql.run(
      `UPDATE tickets SET board_id = ?, number = 99, position = -1,
         column_id = (SELECT id FROM columns WHERE board_id = ?) WHERE id = ?`,
      board.id,
      board.id,
      broken,
    )
    tick('2026-06-02T12:00:00Z')
    assert.equal(await columnOf(good), 'Todo')
    assert.equal(warn.mock.callCount(), 1)
    assert.match(String(warn.mock.calls[0].arguments[0]), /#99 .* no other column/)
    await call('DELETE', `/boards/${board.id}`)
  })

  test('are sent back now with POST /tickets/:id/repeat', async () => {
    const id = await finished()
    const { status, body } = await call<Ticket>('POST', `/tickets/${id}/repeat`, undefined, 'Hudson')
    assert.deepEqual([status, body.repeat!.runs, await columnOf(id)], [200, 1, 'Todo'])
    const [entry] = await activity(id, 'repeated')
    assert.deepEqual([entry.actor, entry.data], ['Hudson', { run: 1 }])

    const code = async (path: string) => {
      const { status, body } = await call<any>('POST', path)
      return [status, body.error.code]
    }
    assert.deepEqual(await code(`/tickets/${id}/repeat`), [409, 'not_done'])
    await patch(id, { repeat: null })
    assert.deepEqual(await code(`/tickets/${id}/repeat`), [409, 'not_repeating'])
    assert.deepEqual(await code('/tickets/nope/repeat'), [404, 'not_found'])
  })

  test('have the repeating tag, which other tickets keep like any tag', async () => {
    const plain = await addTicket({ title: 'Plain', tags: ['Repeating', 'chore'] })
    assert.deepEqual(await tagNames(plain.id), ['Repeating', 'chore'])
    await patch(plain.id, { title: 'Still plain' })
    assert.deepEqual(await tagNames(plain.id), ['Repeating', 'chore'])
    const { id } = await addTicket({ title: 'A', tags: ['chore'], repeat: daily })
    assert.deepEqual(await tagNames(id), ['Repeating', 'chore'])
    const tag = (await detail()).tags.find((tag) => tag.name === 'Repeating')!

    await patch(id, { tags: [] })
    assert.deepEqual(await tagNames(id), ['Repeating'])
    await patch(plain.id, { tags: [tag.id] })
    assert.deepEqual(await tagNames(plain.id), ['Repeating'])
    await call('POST', `/boards/${boardId}/tickets/bulk`, { tickets: [id, plain.id], addTags: ['repeating', 'x'] })
    await call('POST', `/boards/${boardId}/tickets/bulk`, { tickets: [id], removeTags: ['repeating'] })
    assert.deepEqual(
      [await tagNames(id), await tagNames(plain.id)],
      [
        ['Repeating', 'x'],
        ['Repeating', 'x'],
      ],
    )

    await patch(id, { repeat: null })
    assert.deepEqual(await tagNames(id), ['x'])
    await patch(plain.id, { repeat: daily })
    assert.deepEqual(await tagNames(plain.id), ['Repeating', 'x'])
  })

  test('use a repeating tag the board already has, and go on when it is renamed or deleted', async () => {
    const { body: tag } = await call<Tag>('POST', `/boards/${boardId}/tags`, { name: 'Repeating', color: 'pink' })
    const id = await finished()
    assert.deepEqual((await get(id)).tagIds, [tag.id])
    assert.equal((await detail()).tags[0].color, 'pink')
    await call('PATCH', `/tags/${tag.id}`, { name: 'weekly' })
    await call('DELETE', `/tags/${tag.id}`)
    tick('2026-06-02T12:00:00Z')
    assert.equal(await columnOf(id), 'Todo')
  })

  test('can’t be or have sub-tickets', async () => {
    const parent = await addTicket({ title: 'Parent' })
    const child = await addTicket({ title: 'Child', parent: parent.id })
    const repeating = await addTicket({ title: 'Repeating', repeat: daily })
    const other = await addTicket({ title: 'Other' })
    const refused = async (result: Promise<{ status: number; body: any }>) => {
      const { status, body } = await result
      assert.deepEqual([status, body.error?.code], [409, 'repeating_subtickets'])
    }
    await refused(patch(parent.id, { repeat: daily }))
    await refused(patch(child.id, { repeat: daily }))
    await refused(patch(repeating.id, { parent: other.id }))
    await refused(patch(other.id, { parent: repeating.id }))
    await refused(call('POST', `/boards/${boardId}/tickets`, { title: 'X', parent: repeating.id }))
    await refused(call('POST', `/boards/${boardId}/tickets`, { title: 'X', parent: other.id, repeat: daily }))
    await refused(call('POST', `/tickets/${repeating.id}/children`, { title: 'X' }))
    await refused(call('POST', `/tickets/${other.id}/children`, { title: 'X', repeat: daily }))
    assert.equal((await get(parent.id)).repeat, null)
    assert.equal((await get(repeating.id)).parentId, null)
    // Both at once is fine when what is left fits.
    assert.equal((await patch(child.id, { parent: null, repeat: daily })).status, 200)
    assert.equal((await patch(child.id, { parent: parent.id, repeat: null })).status, 200)
  })

  test('can be finished without a pull request, with a comment', async () => {
    const { id } = await addTicket({ title: 'A', column: 'Todo', repeat: daily })
    await call('POST', `/tickets/${id}/claim`, { agent: AGENT, moveTo: 'In progress' })
    const bare = await call<any>('POST', `/tickets/${id}/review`, { agent: AGENT })
    assert.equal(bare.status, 400)
    assert.match(bare.body.error.message, /comment/)
    const { status } = await call('POST', `/tickets/${id}/review`, { agent: AGENT, comment: 'Nothing to update' })
    assert.deepEqual([status, await columnOf(id)], [200, 'In review'])
    assert.equal((await move(id, 'Done')).status, 200)

    const plain = await addTicket({ title: 'B', column: 'Todo' })
    assert.equal((await call('POST', `/tickets/${plain.id}/review`, { agent: AGENT, comment: 'Hi' })).status, 400)
    assert.equal((await move(plain.id, 'Done')).status, 409)
    // With a pull request, it has to be merged as for any ticket.
    const url = 'https://github.com/acme/repeat/pull/3'
    const linked = { title: 'C', repeat: daily, pullRequest: url }
    assert.equal((await call('POST', `/boards/${boardId}/tickets`, { ...linked, column: 'Done' })).status, 409)
    const { id: withPullRequest } = await addTicket({ ...linked, column: 'Todo' })
    assert.equal((await move(withPullRequest, 'Done')).status, 409)
  })

  test('cost what their runs since they were last sent back cost', async () => {
    const { id } = await addTicket({ title: 'A', column: 'Todo', repeat: daily })
    const use = (costUsd: number) =>
      call('POST', `/tickets/${id}/usage`, { agent: AGENT, inputTokens: 1, outputTokens: 1, costUsd })
    await use(1)
    setTime('2026-06-01T11:00:00Z')
    await move(id, 'Done')
    // A run reports its usage when it ends, which may be after its pull request was merged.
    setTime('2026-06-01T11:05:00Z')
    await use(2)
    tick('2026-06-02T12:00:00Z')
    setTime('2026-06-02T13:00:00Z')
    await use(4)
    await move(id, 'Done')
    tick('2026-06-03T14:00:00Z')
    setTime('2026-06-03T15:00:00Z')
    await move(id, 'Done')
    const { body } = await call<Overview>('GET', '/overview?days=7')
    const costs = body.completions.filter((completion) => completion.ticketId === id).map(({ costUsd }) => costUsd)
    assert.deepEqual(costs, [3, 4, null])
  })

  test('count only their latest work in model suggestions', async () => {
    const id = await finished()
    const use = (costUsd: number) =>
      call('POST', `/tickets/${id}/usage`, { agent: 'claude/opus/high', inputTokens: 1, outputTokens: 1, costUsd })
    await use(1)
    tick('2026-06-02T12:00:00Z')
    setTime('2026-06-02T13:00:00Z')
    await use(2)
    await move(id, 'Done')
    const { body } = await call<AgentSuggestion>('GET', `/boards/${boardId}/agent-suggestion?title=Update+dependencies`)
    assert.deepEqual([body.options[0].tickets, body.options[0].costPerFinishedUsd], [1, 2])
  })

  test('are exported and imported with their run count', async () => {
    const id = await finished({ ...daily, end: { after: 1 } })
    tick('2026-06-02T12:00:00Z')
    await move(id, 'Done')
    await addTicket({ title: 'Plain', column: 'Todo' })
    const { body: exported } = await call<any>('GET', `/boards/${boardId}/export`)
    const { status, body: board } = await call<{ id: string }>('POST', '/boards/import', exported)
    assert.equal(status, 201)
    const { body } = await call<BoardDetail>('GET', `/boards/${board.id}`)
    const repeats = Object.fromEntries(body.tickets.map((ticket) => [ticket.title, ticket.repeat]))
    assert.deepEqual(repeats, {
      'Update dependencies': { ...daily, end: { after: 1 }, runs: 1, nextAt: null },
      Plain: null,
    })
    assert.equal(body.tags.filter((tag) => tag.name === 'repeating').length, 1)
    // Exports from before tickets could repeat.
    for (const ticket of exported.tickets) delete ticket.repeat
    assert.equal((await call('POST', '/boards/import', exported)).status, 201)
  })
})
