import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BUG_REPORT_PREFIX, bugDescription, bugTitle } from '../../shared/bugs.ts'
import { parseChecklist } from '../../shared/checklist.ts'

const INTRO = "**Bug report:** reproduce this before fixing it. If it can't be reproduced, ask instead of guessing."
const CHECKLIST = [
  "- [ ] Reproduce the bug, with a failing test where possible. If it can't be reproduced, ask in a comment and stop",
  '- [ ] Find the cause',
  '- [ ] Fix it',
  '- [ ] Show the cause and proof of the fix in the pull request',
].join('\n')

test('a report with every field says it all, then what to do', () => {
  const description = bugDescription({ happened: 'It crashed.\n', expected: 'No crash.', steps: '1. Open\n2. Click' })
  assert.ok(description.startsWith(BUG_REPORT_PREFIX))
  assert.equal(
    description,
    [
      INTRO,
      '## What happened\n\nIt crashed.',
      '## Expected\n\nNo crash.',
      '## Steps to reproduce\n\n1. Open\n2. Click',
      CHECKLIST,
    ].join('\n\n'),
  )
})

test('empty sections are left out', () => {
  const description = bugDescription({ happened: 'It crashed.', expected: '', steps: ' \n ' })
  assert.ok(description.startsWith(BUG_REPORT_PREFIX))
  assert.equal(description, [INTRO, '## What happened\n\nIt crashed.', CHECKLIST].join('\n\n'))
})

test('markdown in the text is kept as written', () => {
  const happened = '\n\n    indented code\n\n# A heading\n\n```sh\n- [ ] not a step\n```\n\n**bold** [link](http://x)'
  const description = bugDescription({ happened, expected: '', steps: '' })
  assert.ok(description.startsWith(BUG_REPORT_PREFIX))
  assert.ok(description.includes(`## What happened\n\n${happened.slice(2)}\n\n- [ ] Reproduce`))
  assert.equal(parseChecklist(description).length, 4)
})

test("a code block left open doesn't swallow the rest of the report", () => {
  for (const [happened, fence] of [
    ['```\nTypeError: x', '```'],
    ['````md\n```\ninside', '````'],
    ['~~~\n```', '~~~'],
  ]) {
    const description = bugDescription({ happened, expected: 'No error.', steps: '' })
    assert.ok(description.includes(`${happened}\n${fence}\n\n## Expected`), happened)
  }
})

test('the title is the one given, else the first line of what happened', () => {
  assert.equal(bugTitle(' Login fails ', 'Something else'), 'Login fails')
  assert.equal(bugTitle('', '**The board** is `blank`\nafter a reload'), 'The board is blank')
  assert.equal(bugTitle('', '```text\nTypeError: x is undefined\n```'), 'TypeError: x is undefined')
  assert.equal(bugTitle('', '???'), 'Bug report')
})
