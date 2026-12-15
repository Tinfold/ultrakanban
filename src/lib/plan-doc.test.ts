import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { PlanComment } from '@shared/domain'
import { blockFor, diffLines, splitBlocks, summaryText, threadsOf, withContext } from './plan-doc.ts'

const doc = `# Dark mode

Add a dark theme, in two steps.
It follows the system setting.

## Steps

1. Theme tokens
2. The toggle
   - in the header
   - and in settings

- [ ] A task

\`\`\`ts
const theme = 'dark'

export default theme
\`\`\`

| Ticket | Size |
| --- | --- |
| T1 | S |

---
Last words.`

describe('plan documents', () => {
  test('split into the blocks a person comments on, with their lines', () => {
    const blocks = splitBlocks(doc)
    assert.deepEqual(
      blocks.map((b) => [b.kind, b.startLine, b.endLine]),
      [
        ['heading', 1, 1],
        ['text', 3, 4],
        ['heading', 6, 6],
        ['list-item', 8, 8],
        ['list-item', 9, 11],
        ['list-item', 13, 13],
        ['code', 15, 19],
        ['table', 21, 23],
        ['text', 26, 26],
      ],
    )
    assert.equal(blocks[4].text, '2. The toggle\n   - in the header\n   - and in settings')
    // A blank line inside a code block doesn't split it.
    assert.match(blocks[6].text, /const theme[\s\S]*export default theme\n```$/)
  })

  test('a list item goes on through blank lines followed by indented ones', () => {
    const blocks = splitBlocks('- One\n\n  more of one\n\n- Two\nlazy line')
    assert.deepEqual(
      blocks.map((b) => [b.startLine, b.endLine]),
      [
        [1, 3],
        [5, 6],
      ],
    )
  })

  test('an unclosed code block runs to the end', () => {
    assert.deepEqual(
      splitBlocks('```\ncode\nmore').map((b) => [b.kind, b.startLine, b.endLine]),
      [['code', 1, 3]],
    )
  })

  test('a thread shows under the last block its lines overlap', () => {
    const blocks = splitBlocks(doc)
    assert.equal(blockFor(blocks, { startLine: 3, endLine: 3 })?.startLine, 3)
    assert.equal(blockFor(blocks, { startLine: 1, endLine: 9 })?.startLine, 9)
    // A blank line between blocks belongs to none.
    assert.equal(blockFor(blocks, { startLine: 2, endLine: 2 }), null)
    assert.equal(blockFor(blocks, { startLine: 90, endLine: 99 }), null)
  })

  test('comments as threads', () => {
    const comment = (id: string, parentId: string | null) => ({ id, parentId }) as PlanComment
    const threads = threadsOf([comment('a', null), comment('b', null), comment('c', 'a'), comment('d', 'a')])
    assert.deepEqual(
      threads.map((t) => [t.root.id, t.replies.map((r) => r.id)]),
      [
        ['a', ['c', 'd']],
        ['b', []],
      ],
    )
  })

  test('line diff', () => {
    const diff = diffLines('a\nb\nc\nd', 'a\nc\nd\ne')
    assert.deepEqual(
      diff.map((l) => `${l.kind[0]} ${l.text} ${l.oldLine ?? '-'} ${l.newLine ?? '-'}`),
      ['s a 1 1', 'r b 2 -', 's c 3 2', 's d 4 3', 'a e - 4'],
    )
    assert.deepEqual(
      diffLines('', 'x').map((l) => l.kind),
      ['added'],
    )
  })

  test('diff context leaves out far unchanged lines', () => {
    const before = Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n')
    const after = before.replace('line 10', 'changed')
    const shown = withContext(diffLines(before, after), 2)
    assert.equal(shown[0], null)
    assert.equal(shown.at(-1), null)
    assert.deepEqual(
      shown.filter((l) => l !== null).map((l) => l.text),
      ['line 8', 'line 9', 'line 10', 'changed', 'line 11', 'line 12'],
    )
  })

  test('a comment summed up as one line of plain text', () => {
    assert.equal(summaryText('> Should it follow the system?\n\nYes, **follow** it.'), 'Yes, follow it.')
    assert.equal(summaryText('> only a quote'), 'only a quote')
    assert.equal(
      summaryText('## Also\n- [ ] handle `index.html`\n- see [the docs](https://example.com)'),
      'Also handle index.html see the docs',
    )
    assert.equal(summaryText('snake_case_name stays'), 'snake_case_name stays')
  })
})
