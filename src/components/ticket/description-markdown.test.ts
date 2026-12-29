import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { JSONContent } from '@tiptap/core'
import { MarkdownManager } from '@tiptap/markdown'
import { FencedCodeBlock } from './code-block-node.ts'
import { descriptionContent } from './description-extensions.ts'

const manager = new MarkdownManager({ extensions: descriptionContent(FencedCodeBlock) })
const save = (markdown: string) => manager.serialize(manager.parse(markdown))

/** The text of the code blocks in a description, as the editor holds it. */
function codeIn(markdown: string) {
  const collect = (node: JSONContent): string[] =>
    node.type === 'codeBlock' ? [node.content?.[0]?.text ?? ''] : (node.content ?? []).flatMap(collect)
  return collect(manager.parse(markdown))
}

const fenced = (code: string, fence = '```') => `${fence}mermaid\n${code}\n${fence}`

const DIAGRAMS = {
  'blank lines': '\nflowchart LR\n\n\n  A --> B\n\n',
  'indentation and trailing spaces': '    mindmap\n  root  \n    A\n      B',
  comments: '%% first\nflowchart LR\n  %% A --> C\n  A --> B %% last',
  'an init directive': '%%{init: {"theme": "forest", "flowchart": {"curve": "basis"}}}%%\nflowchart LR\n  A --> B',
  'front matter': '---\ntitle: Hi\nconfig:\n  look: handDrawn\n---\nflowchart LR\n  A --> B',
  'line breaks and entities': 'flowchart LR\n  A["one<br/>two<br>three"] -->|"&lt;b&gt; #quot;"| B["`*x* _y_`"] & C',
}

describe('mermaid blocks in a description', () => {
  for (const [name, code] of Object.entries(DIAGRAMS)) {
    it(`keep ${name}`, () => {
      const markdown = `Before\n\n${fenced(code)}\n\nAfter`
      assert.deepEqual(codeIn(markdown), [code])
      assert.equal(save(markdown), markdown)
      assert.equal(save(markdown.replace('Before', 'Edited')), markdown.replace('Before', 'Edited'))
    })

    for (const [list, marker] of [
      ['a bullet', '- '],
      ['a checklist', '- [ ] '],
      ['a numbered', '1. '],
      ['a long numbered', '10. '],
    ]) {
      it(`keep ${name} in ${list} list`, () => {
        const indent = ' '.repeat(marker === '- [ ] ' ? 2 : marker.length)
        const block = fenced(code).replace(/^(?=.)/gm, indent)
        const markdown = `${marker}item\n\n${block}`
        assert.deepEqual(codeIn(markdown), [code])
        assert.deepEqual(codeIn(save(save(markdown))), [code])
      })
    }
  }

  it('keep tabs and lines of only spaces', () => {
    const markdown = fenced('mindmap\n\troot\n\t\tA\n    \n\t\tB\n  ')
    assert.equal(save(markdown), markdown)
  })

  it('keep a fence inside the block', () => {
    const markdown = fenced('flowchart LR\n  A --> B\n```\n%% x', '````')
    assert.equal(save(markdown), markdown)
  })

  it('stay empty', () => {
    assert.deepEqual(codeIn(save('```mermaid\n```')), [''])
  })
})

describe('numbered lists', () => {
  it('keep their nested blocks', () => {
    const markdown = '1. one\n   - a\n     - b\n   > quote\n2. two\n   1. three\n   2. four'
    assert.equal(save(markdown), markdown)
  })
})
