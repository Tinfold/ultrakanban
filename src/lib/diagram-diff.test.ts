import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { collectDiagrams, diffDiagrams, frontMatterAsCode, normalizeText, renderedAs } from './diagram-diff.ts'

const fenced = (source: string) => `\`\`\`mermaid\n${source}\n\`\`\``
/** A document with a paragraph before each diagram, so that the nth (from 0) is on line 3 + 6n. */
const doc = (...sources: string[]) => sources.map((source) => `Text\n\n${fenced(source)}\n`).join('\n')

/** The diff as sources, with the line in the new version of what is drawn there. */
function diff(before: string, after: string) {
  const { changed, added, removed } = diffDiagrams(collectDiagrams(before), collectDiagrams(after))
  return {
    changed: changed.map((pair) => [pair.before.source, pair.after.source, pair.after.line]),
    added: added.map((block) => [block.source, block.line]),
    removed: removed.map((block) => block.source),
  }
}

describe('collectDiagrams', () => {
  test('finds mermaid blocks only, with the line their fence opens on', () => {
    const markdown = `# Title\n\n${fenced('A\nB')}\n\n\`\`\`ts\nx\n\`\`\`\n\n~~~mermaid title\nC\n~~~\n`
    assert.deepEqual(collectDiagrams(markdown), [
      { source: 'A\nB', line: 3 },
      { source: 'C', line: 12 },
    ])
  })

  test('finds them in lists and quotes, without their indentation', () => {
    const markdown = '- Item\n\n  ```mermaid\n  A\n    B\n  ```\n\n> ```mermaid\n> C\n> ```\n'
    assert.deepEqual(collectDiagrams(markdown), [
      { source: 'A\n  B', line: 3 },
      { source: 'C', line: 8 },
    ])
  })

  test('leaves out a block shown as an example in another', () => {
    assert.deepEqual(collectDiagrams(`\`\`\`\`md\n${fenced('A')}\n\`\`\`\`\n`), [])
  })
})

describe('diffDiagrams', () => {
  test('the same diagrams on other lines are unchanged', () => {
    assert.deepEqual(diff(doc('A', 'B'), `More text\n\n${doc('A', 'B')}`), { changed: [], added: [], removed: [] })
  })

  test('pairs a changed diagram with what it was', () => {
    assert.deepEqual(diff(doc('A', 'B', 'C'), doc('A', 'B2', 'C')), {
      changed: [['B', 'B2', 9]],
      added: [],
      removed: [],
    })
  })

  test('finds an added diagram between two others', () => {
    assert.deepEqual(diff(doc('A', 'B'), doc('A', 'New', 'B')), { changed: [], added: [['New', 9]], removed: [] })
  })

  test('finds a removed diagram', () => {
    assert.deepEqual(diff(doc('A', 'B', 'C'), doc('A', 'C')), { changed: [], added: [], removed: ['B'] })
  })

  test('pairs what is left between two matches in order, and the rest is added or removed', () => {
    assert.deepEqual(diff(doc('A', 'B', 'C', 'D'), doc('A2', 'B', 'C2', 'D2', 'E')), {
      changed: [
        ['A', 'A2', 3],
        ['C', 'C2', 15],
        ['D', 'D2', 21],
      ],
      added: [['E', 27]],
      removed: [],
    })
    assert.deepEqual(diff(doc('A', 'B', 'C'), doc('A2', 'C')), {
      changed: [['A', 'A2', 3]],
      added: [],
      removed: ['B'],
    })
  })

  test('of two that swapped places one stays, and the other is removed and added', () => {
    assert.deepEqual(diff(doc('A', 'B'), doc('B', 'A')), { changed: [], added: [['A', 9]], removed: ['A'] })
  })

  test('tells identical duplicates apart by their order', () => {
    assert.deepEqual(diff(doc('A', 'A', 'B'), doc('A', 'A2', 'B')), {
      changed: [['A', 'A2', 9]],
      added: [],
      removed: [],
    })
    assert.deepEqual(diff(doc('A', 'A'), doc('A', 'A', 'A')), { changed: [], added: [['A', 15]], removed: [] })
    assert.deepEqual(diff(doc('A', 'A'), doc('A')), { changed: [], added: [], removed: ['A'] })
  })

  test('compares one inside a list, and indenting it changes nothing', () => {
    const item = (source: string) => `1. Step\n\n   \`\`\`mermaid\n   ${source}\n   \`\`\`\n`
    assert.deepEqual(diff(item('A'), item('B')), { changed: [['A', 'B', 3]], added: [], removed: [] })
    assert.deepEqual(diff(doc('A'), item('A')), { changed: [], added: [], removed: [] })
  })
})

describe('renderedAs', () => {
  test('goes by the extension, in any case', () => {
    assert.equal(renderedAs('docs/README.MD'), 'markdown')
    assert.equal(renderedAs('a.markdown'), 'markdown')
    assert.equal(renderedAs('a.mmd'), 'diagram')
    assert.equal(renderedAs('a.Mermaid'), 'diagram')
    for (const path of ['a.mdx', 'md', 'a.md.ts', 'readme']) assert.equal(renderedAs(path), null)
  })
})

describe('frontMatterAsCode', () => {
  test('fences it, with every line where it was', () => {
    assert.equal(frontMatterAsCode('---\ntitle: T\n---\n\n# H\n'), '```yaml\ntitle: T\n```\n\n# H\n')
    assert.equal(frontMatterAsCode('---\n---'), '```yaml\n```')
  })

  test('is not closed by a fence in the YAML', () => {
    const markdown = frontMatterAsCode(`---\nexample: |\n${fenced('A')}\n---\n${fenced('B')}\n`)
    assert.ok(markdown.startsWith('````yaml\n'))
    assert.deepEqual(collectDiagrams(markdown), [{ source: 'B', line: 7 }])
  })

  test('leaves a rule alone', () => {
    for (const markdown of ['Text\n\n---\n\nMore\n\n---\n', '---\n\nOne rule\n', '----\na\n----\n']) {
      assert.equal(frontMatterAsCode(markdown), markdown)
    }
  })
})

test('normalizeText drops the byte order mark and carriage returns', () => {
  assert.equal(normalizeText('\uFEFFa\r\nb\rc\n'), 'a\nb\nc\n')
})
