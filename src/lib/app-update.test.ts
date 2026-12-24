import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isUpToDate } from './app-update.ts'

const current = { state: 'done', behind: 0, ahead: 0, commit: 'abc', runningCommit: 'abc' } as const

test('the board is up to date only when it runs the newest commit', () => {
  assert.equal(isUpToDate(current), true)
  assert.equal(isUpToDate({ ...current, state: 'idle' }), true)
  assert.equal(isUpToDate({ ...current, behind: 1 }), false)
  assert.equal(isUpToDate({ ...current, ahead: 1 }), false)
  assert.equal(isUpToDate({ ...current, runningCommit: 'older' }), false)
})

test('it is not when a commit is unknown, or an update failed or is going on', () => {
  assert.equal(isUpToDate({ ...current, behind: null }), false)
  assert.equal(isUpToDate({ ...current, runningCommit: null }), false)
  assert.equal(isUpToDate({ ...current, commit: null, runningCommit: null }), false)
  for (const state of ['requested', 'running', 'failed'] as const) {
    assert.equal(isUpToDate({ ...current, state }), false)
  }
})
