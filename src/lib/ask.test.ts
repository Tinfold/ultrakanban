import assert from 'node:assert/strict'
import { test } from 'node:test'
import { askTitle } from './ask.ts'

test('an ask is titled by the first line of its question', () => {
  assert.equal(askTitle('\n  Where is auth?  \nI mean the API keys.'), 'Where is auth?')
  assert.equal(askTitle('a'.repeat(100)), 'a'.repeat(100))
})

test('a long first line is cut at a word', () => {
  assert.equal(askTitle('word '.repeat(40)), `${'word '.repeat(20).trimEnd()}…`)
  assert.equal(askTitle('a'.repeat(150)), `${'a'.repeat(100)}…`)
  assert.equal(askTitle(`${'a'.repeat(99)}😀 and more`), `${'a'.repeat(99)}…`)
})
