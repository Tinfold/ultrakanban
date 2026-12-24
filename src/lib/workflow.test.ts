import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { BoardDetail, Ticket } from '@shared/domain'
import { isQuestion, repeatPlace, requiresMergedPullRequest, ticketRepeatStatus } from './workflow'

const detail = {
  board: { doneColumnId: 'done' },
  columns: [
    { id: 'todo', name: 'Todo' },
    { id: 'gone', name: 'Cancelled' },
  ],
  tags: [{ id: 'q', name: 'Question' }],
} as BoardDetail
const ticket = (changes: Partial<Ticket> = {}) =>
  ({ columnId: 'todo', tagIds: [], pullRequest: null, repeat: null, ...changes }) as Ticket

describe('workflow', () => {
  test('knows a question by its tag', () => {
    assert.equal(isQuestion(detail, ticket({ tagIds: ['q'] })), true)
    assert.equal(isQuestion(detail, ticket()), false)
  })

  test('the done column needs a merged pull request, except of questions and repeating tickets without one', () => {
    const needs = (changes: Partial<Ticket>, column = 'done') =>
      requiresMergedPullRequest(detail, ticket(changes), column)
    const open = { state: 'open' } as Ticket['pullRequest']
    assert.equal(needs({}), true)
    assert.equal(needs({ pullRequest: open }), true)
    assert.equal(needs({ pullRequest: { state: 'merged' } as Ticket['pullRequest'] }), false)
    assert.equal(needs({ tagIds: ['q'] }), false)
    assert.equal(needs({ tagIds: ['q'], pullRequest: open }), true)
    assert.equal(needs({}, 'todo'), false)
    assert.equal(needs({ columnId: 'done' }), false)
  })

  test('tells the done and cancelled columns from the others', () => {
    assert.deepEqual(
      ['done', 'gone', 'todo'].map((id) => repeatPlace(detail, id)),
      ['done', 'cancelled', 'other'],
    )
  })

  test('has no repeat status for a ticket that does not repeat', () => {
    assert.equal(ticketRepeatStatus(detail, ticket()), null)
  })
})
