import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { Activity, BoardDetail, Ticket } from '@shared/domain'
import { isConversation, questionBadge, questionMessages, questionState } from './question'

const detail = {
  board: { agentName: null, reviewColumnId: 'review', doneColumnId: 'done' },
  columns: [
    { id: 'todo', name: 'Todo' },
    { id: 'review', name: 'Review' },
    { id: 'done', name: 'Done' },
    { id: 'gone', name: 'Cancelled' },
  ],
  tags: [{ id: 'q', name: 'question' }],
} as BoardDetail

const now = Date.parse('2026-01-01T12:00:00Z')
const run = (minutesSilent: number) =>
  ({ seenAt: new Date(now - minutesSilent * 60_000).toISOString() }) as Ticket['run']
const ticket = (changes: Partial<Ticket> = {}) =>
  ({
    columnId: 'todo',
    tagIds: ['q'],
    pullRequest: null,
    assignee: 'claude/opus/high',
    run: null,
    archived: false,
    ...changes,
  }) as Ticket

const comment = (actor: string, body = 'An answer.') =>
  ({ type: 'comment', actor, data: { body } }) as Extract<Activity, { type: 'comment' }>
const stateOf = (changes: Partial<Ticket>, ...comments: Activity[]) => {
  const asked = ticket(changes)
  return questionState(detail, asked, questionMessages(detail, asked, comments), now)
}

describe('question', () => {
  test('a question with a pull request reads like any ticket', () => {
    assert.equal(isConversation(detail, ticket()), true)
    assert.equal(isConversation(detail, ticket({ tagIds: [] })), false)
    assert.equal(isConversation(detail, ticket({ pullRequest: {} as Ticket['pullRequest'] })), false)
  })

  test('the card says answering with a run going on, and answered in review', () => {
    assert.equal(questionBadge(detail, ticket({ run: run(1) }), now), 'answering')
    assert.equal(questionBadge(detail, ticket({ columnId: 'review', run: run(1) }), now), 'answering')
    assert.equal(questionBadge(detail, ticket({ columnId: 'review' }), now), 'answered')
    // A silent run has ended.
    assert.equal(questionBadge(detail, ticket({ columnId: 'review', run: run(11) }), now), 'answered')
    assert.equal(questionBadge(detail, ticket(), now), null)
    assert.equal(questionBadge(detail, ticket({ columnId: 'done' }), now), null)
    assert.equal(questionBadge(detail, ticket({ columnId: 'review', tagIds: [] }), now), null)
  })

  test('tells answers, follow-ups and the loop apart, and leaves other activity out', () => {
    const activity = [
      { type: 'moved', actor: 'me' } as Activity,
      comment('claude/sonnet/high'),
      comment('me'),
      comment('claude-loop'),
      comment('codex'),
      comment('codex/gpt-5/high'),
    ]
    assert.deepEqual(
      questionMessages(detail, { assignee: 'codex' }, activity).map(({ from }) => from),
      ['agent', 'person', 'loop', 'agent', 'agent'],
    )
  })

  test('waits for the agent before the first run', () => {
    assert.deepEqual(stateOf({ assignee: null }), { answered: false, pending: 'waiting' })
    assert.deepEqual(stateOf({}, comment('me', 'ok')), { answered: false, pending: 'waiting' })
    // The agent asked something itself, so it isn't the one waited for.
    assert.deepEqual(stateOf({}, comment('claude', 'Which one?')), { answered: false, pending: null })
  })

  test('is answering while a run goes on', () => {
    assert.deepEqual(stateOf({ run: run(0) }), { answered: false, pending: 'answering' })
    assert.deepEqual(stateOf({ columnId: 'review', run: run(0) }, comment('claude'), comment('me', 'And?')), {
      answered: true,
      pending: 'answering',
    })
  })

  test('is answered once an agent commented and it reached review', () => {
    const review = { columnId: 'review' }
    assert.deepEqual(stateOf(review, comment('claude')), { answered: true, pending: null })
    assert.deepEqual(stateOf(review, comment('claude'), comment('claude-loop')), { answered: true, pending: null })
    assert.deepEqual(stateOf({ columnId: 'done' }, comment('claude'), comment('me', 'And?')), {
      answered: true,
      pending: null,
    })
    assert.deepEqual(stateOf({ columnId: 'gone' }), { answered: false, pending: null })
    // Moved to review by hand, without an answer.
    assert.deepEqual(stateOf(review), { answered: false, pending: 'waiting' })
  })

  test('a follow-up waits for its answer, and a thank you does not', () => {
    const after = (body: string, answer = 'An answer.') =>
      stateOf({ columnId: 'review' }, comment('claude', answer), comment('me', body)).pending
    assert.equal(after('And why?'), 'waiting')
    assert.equal(after('Thanks!'), null)
    assert.equal(after('👍'), null)
    // An "ok" may answer what the agent asked.
    assert.equal(after('ok', 'Should I look further?'), 'waiting')
  })
})
