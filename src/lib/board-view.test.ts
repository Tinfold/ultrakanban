import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { BoardDetail, Ticket } from '@shared/domain'
import {
  activeFilterCount,
  ARCHIVED_LANE,
  DEFAULT_VIEW,
  dropEffect,
  filterTickets,
  fittingCount,
  groupTickets,
  laneOrder,
  outsideAgent,
  type ViewPrefs,
} from './board-view.ts'

const ticket = (over: Partial<Ticket>) =>
  ({ archived: false, title: 't', description: '', tagIds: [], number: 1, assignee: null, ...over }) as Ticket

describe('model, effort and estimate filters', () => {
  const tickets = [
    ticket({ number: 1, agentModel: 'opus', agentEffort: 'high', estimate: 'L' }),
    ticket({ number: 2, agentModel: null, agentEffort: null, estimate: null }),
  ]
  const run = (filter: object) =>
    filterTickets(tickets, { ...DEFAULT_VIEW.filter, ...filter }, '', new Map()).map((t) => t.number)
  test('filters', () => {
    assert.deepEqual(run({ models: ['opus'] }), [1])
    assert.deepEqual(run({ models: [null] }), [2])
    assert.deepEqual(run({ efforts: ['high'] }), [1])
    assert.deepEqual(run({ estimates: [null] }), [2])
    assert.deepEqual(run({}), [1, 2])
  })
  test('counts', () => {
    assert.equal(activeFilterCount({ ...DEFAULT_VIEW.filter, models: ['a'], efforts: ['low'], estimates: ['S'] }), 3)
  })
})

describe('repeating filter', () => {
  const repeat = {
    schedule: { kind: 'interval', every: 1, unit: 'days' },
    timeZone: 'UTC',
    end: null,
    runs: 0,
  } as const
  const tickets = [
    ticket({ number: 1, repeat: { ...repeat, nextAt: null } }),
    ticket({ number: 2, repeat: null }),
    ticket({ number: 3, repeat: { ...repeat, end: { after: 1 }, runs: 1, nextAt: null } }),
  ]
  const run = (filter: object) =>
    filterTickets(tickets, { ...DEFAULT_VIEW.filter, ...filter }, '', new Map()).map((t) => t.number)
  test('leaves only tickets that repeat, ended ones included', () => {
    assert.deepEqual(run({ repeating: true }), [1, 3])
  })
  test('is off when false or missing, as in saved preferences without it', () => {
    assert.deepEqual(run({ repeating: false }), [1, 2, 3])
    assert.deepEqual(run({}), [1, 2, 3])
  })
  test('counts as one filter', () => {
    assert.equal(activeFilterCount({ ...DEFAULT_VIEW.filter, repeating: true }), 1)
    assert.equal(activeFilterCount(DEFAULT_VIEW.filter), 0)
  })
})

describe('outsideAgent', () => {
  const board = { agentEnabled: true, agentName: null }
  const progress = { name: 'In Progress' }
  const held = (assignee: string | null) => ({ assignee })
  test("is whoever holds a ticket in progress that isn't the board's agent", () => {
    assert.equal(outsideAgent(held('codex/gpt-5/high'), board, progress), 'codex/gpt-5/high')
    assert.equal(outsideAgent(held('me'), board, progress), 'me')
    assert.equal(outsideAgent(held('claudette'), board, progress), 'claudette')
  })
  test("is null for the board's agent, its loop and its workers", () => {
    for (const name of ['claude', 'claude-loop', 'claude/opus/high'])
      assert.equal(outsideAgent(held(name), board, progress), null)
    const named = { agentEnabled: true, agentName: 'bot' }
    assert.equal(outsideAgent(held('bot/sonnet/low'), named, progress), null)
    assert.equal(outsideAgent(held('claude/opus/high'), named, progress), 'claude/opus/high')
  })
  test('is null when unassigned, outside the In progress column or on a board without its agent on', () => {
    assert.equal(outsideAgent(held(null), board, progress), null)
    assert.equal(outsideAgent(held('me'), board, { name: 'Todo' }), null)
    assert.equal(outsideAgent(held('me'), board, undefined), null)
    assert.equal(outsideAgent(held('me'), { agentEnabled: false, agentName: null }, progress), null)
  })
})

describe('the archived lane', () => {
  const at = (id: string, number: number, columnId: string, archived = false) =>
    ticket({ id, number, columnId, archived, position: number, title: `Ticket ${id}` })
  const tickets = [
    at('a', 1, 'todo'),
    at('b', 2, 'done', true),
    at('c', 3, 'done'),
    at('d', 12, 'todo', true),
    at('e', 5, 'done', true),
  ]
  const detail = (doneColumnId: string | null, of = tickets, columnIds = ['todo', 'done', 'later']) =>
    ({ board: { doneColumnId }, columns: columnIds.map((id) => ({ id })), tickets: of }) as unknown as BoardDetail

  test('has the archived tickets of every column, highest number first, and their columns do not', () => {
    for (const sort of ['manual', 'title'] as const)
      assert.deepEqual(groupTickets(detail('done'), tickets, sort), {
        todo: ['a'],
        done: ['c'],
        later: [],
        [ARCHIVED_LANE]: ['d', 'e', 'b'],
      })
  })

  test('is searched and filtered like the columns, whatever stored settings say about showing archived tickets', () => {
    const stored = { ...DEFAULT_VIEW, showArchived: false } as ViewPrefs
    const ids = (query: string) => filterTickets(tickets, stored.filter, query, new Map()).map((t) => t.id)
    assert.deepEqual(ids(''), ['a', 'b', 'c', 'd', 'e'])
    assert.deepEqual(ids('ticket e'), ['e'])
  })

  test('comes after the done column, or else last once there are archived tickets', () => {
    const active = tickets.filter((t) => !t.archived)
    assert.deepEqual(laneOrder(detail('done', active)), ['todo', 'done', ARCHIVED_LANE, 'later'])
    assert.deepEqual(laneOrder(detail(null)), ['todo', 'done', 'later', ARCHIVED_LANE])
    assert.deepEqual(laneOrder(detail(null, active)), ['todo', 'done', 'later'])
    assert.deepEqual(laneOrder(detail(null, [], [])), [])
  })

  test('a drop archives, unarchives or moves', () => {
    const [active, archived] = tickets
    assert.equal(dropEffect(active, ARCHIVED_LANE), 'archive')
    assert.equal(dropEffect(archived, ARCHIVED_LANE), null)
    assert.equal(dropEffect(archived, 'done'), 'unarchive')
    assert.equal(dropEffect(archived, 'todo'), 'move')
    assert.equal(dropEffect(active, 'todo'), null)
  })
})

describe('fittingCount', () => {
  test('fits what it can, leaving room for "+N" only when something is left out', () => {
    assert.equal(fittingCount([40, 40], 84, 4, 20), 2)
    assert.equal(fittingCount([40, 40], 83, 4, 20), 1)
    assert.equal(fittingCount([40, 40, 40], 84, 4, 20), 1)
    assert.equal(fittingCount([40, 40, 40], 108, 4, 20), 2)
    assert.equal(fittingCount([40], 30, 4, 20), 0)
    assert.equal(fittingCount([], 0, 4, 20), 0)
  })
})
