import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { questionPrefill } from './create-prefill.ts'

const question = { title: 'Where are migrations?', number: 12 }
const answer =
  'In [`server/db.ts`](https://example.com/server/db.ts#L1):\n\n- append at the end\n\n```ts\nmigrate()\n```'

describe('questionPrefill', () => {
  it('fills a ticket with the question’s title, the answer as it is and the question’s number', () => {
    assert.deepEqual(questionPrefill('ticket', question, answer), {
      ticket: { title: question.title, description: `${answer}\n\nFrom question #12.` },
    })
  })

  it('fills a plan’s goal the same way', () => {
    assert.deepEqual(questionPrefill('plan', question, answer), {
      plan: { title: question.title, goal: `${answer}\n\nFrom question #12.` },
    })
  })

  it('puts one blank line before the last line, whatever the answer ends with', () => {
    const { ticket } = questionPrefill('ticket', question, 'Yes.\n\n\n')
    assert.equal(ticket?.description, 'Yes.\n\nFrom question #12.')
  })
})
