import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { BoardDetail, Repeat, Ticket } from '@shared/domain'
import { moveTicket, patchTicket } from './board-updates.ts'

const DAY_MS = 24 * 60 * 60_000
const daily = { schedule: { kind: 'interval', every: 1, unit: 'days' }, timeZone: 'UTC', end: null } as const

const board = (over: Partial<Ticket> = {}) =>
  ({
    board: { doneColumnId: 'done' },
    columns: [
      { id: 'todo', name: 'Todo' },
      { id: 'done', name: 'Done' },
    ],
    tags: [
      { id: 'bug', name: 'bug' },
      { id: 'marker', name: 'Repeating' },
    ],
    tickets: [{ id: 'a', columnId: 'todo', position: 0, tagIds: ['bug'], repeat: null, ...over }],
  }) as unknown as BoardDetail

const about = (iso: string | null | undefined, at: number) =>
  assert.ok(iso && Math.abs(Date.parse(iso) - at) < 60_000, `${iso} isn't about ${new Date(at).toISOString()}`)

describe('optimistic repeat updates', () => {
  test('turning it on starts the runs from 0 and adds the tag', () => {
    const [ticket] = patchTicket(board(), 'a', { repeat: daily }).tickets
    assert.deepEqual(ticket.repeat, { ...daily, runs: 0, nextAt: null })
    assert.deepEqual(ticket.tagIds, ['bug', 'marker'])
  })
  test('turning it off removes the tag', () => {
    const on = patchTicket(board(), 'a', { repeat: daily })
    const [ticket] = patchTicket(on, 'a', { repeat: null }).tickets
    assert.equal(ticket.repeat, null)
    assert.deepEqual(ticket.tagIds, ['bug'])
  })
  test('other changes leave it alone', () => {
    const on = patchTicket(board(), 'a', { repeat: daily })
    const [ticket] = patchTicket(on, 'a', { title: 'New' }).tickets
    assert.deepEqual([ticket.title, ticket.repeat], ['New', on.tickets[0].repeat])
  })
  test('in the done column, a new schedule counts from now and a new end keeps the time', () => {
    const movedAt = new Date(Date.now() - DAY_MS / 2).toISOString()
    const repeat: Repeat = { ...daily, runs: 2, nextAt: new Date(Date.now() + DAY_MS / 2).toISOString() }
    const done = board({ columnId: 'done', movedAt, repeat })
    const set = (change: object) => patchTicket(done, 'a', { repeat: { ...daily, ...change } }).tickets[0].repeat
    const rescheduled = set({ schedule: { kind: 'interval', every: 2, unit: 'days' } })
    assert.equal(rescheduled?.runs, 2)
    about(rescheduled?.nextAt, Date.now() + 2 * DAY_MS)
    about(set({ end: { after: 3 } })?.nextAt, Date.now() + DAY_MS / 2)
    assert.equal(set({ end: { after: 2 } })?.nextAt, null)
  })
  test('moving into the done column gives it a next run, and out of it takes that away', () => {
    const done = moveTicket(patchTicket(board(), 'a', { repeat: daily }), 'a', 'done')
    about(done.tickets[0].repeat?.nextAt, Date.now() + DAY_MS)
    assert.equal(moveTicket(done, 'a', 'done', 0).tickets[0].repeat?.nextAt, done.tickets[0].repeat?.nextAt)
    assert.equal(moveTicket(done, 'a', 'todo').tickets[0].repeat?.nextAt, null)
  })
})
