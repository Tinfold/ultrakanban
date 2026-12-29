import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { type DiagramTheme, renderDiagram } from './mermaid.ts'

const FLOWCHART = 'flowchart LR\n  A[Start] --> B[End]'

async function draw(source: string, theme: DiagramTheme = 'light') {
  const result = await renderDiagram(source, 'd1', theme)
  assert.ok(result.ok, result.ok ? '' : result.message)
  return result
}

async function fail(source: string) {
  const result = await renderDiagram(source, 'd1', 'light')
  assert.ok(!result.ok)
  return result
}

describe('renderDiagram', () => {
  it('draws a diagram with its natural size, under the id it is given', async () => {
    const { svg, width, height } = await draw(FLOWCHART)
    assert.match(svg, /^<svg [^>]*\bid="d1"/)
    assert.match(svg, />Start</)
    assert.ok(width > 0 && height > 0)
    assert.ok(svg.includes(`viewBox="0 0 ${width} ${height}"`))
  })

  it('draws light and dark differently', async () => {
    assert.notEqual((await draw(FLOWCHART, 'light')).svg, (await draw(FLOWCHART, 'dark')).svg)
  })

  it('says what is wrong with a diagram, and on which line', async () => {
    const error = await fail('flowchart LR\n  A --> B\n  B --[ C')
    assert.equal(error.line, 3)
    assert.match(error.message, /Unclosed edge label/)
    assert.ok(!error.message.includes('\n'))
  })

  it('counts the lines of front matter', async () => {
    assert.equal((await fail('---\ntitle: T\n---\nflowchart LR\n  B --[ C')).line, 5)
  })

  it('gives no line for an error that is not on one', async () => {
    assert.equal((await fail('not a diagram')).line, null)
    assert.equal((await fail('')).line, null)
    const tooLong = await fail(`flowchart LR\n${'A-->B\n'.repeat(10_000)}`)
    assert.equal(tooLong.line, null)
    assert.match(tooLong.message, /over the limit/)
  })

  it('ignores a theme set in the diagram', async () => {
    for (const theme of ['light', 'dark'] as const) {
      const { svg } = await draw(FLOWCHART, theme)
      const frontMatter = `---\nconfig:\n  theme: forest\n  themeCSS: "* { fill: red }"\n  themeVariables:\n    primaryColor: "#ff0000"\n---\n${FLOWCHART}`
      const directive = `%%{init: {"theme": "forest", "themeCSS": "* { fill: red }", "themeVariables": {"primaryColor": "#ff0000"}, "secure": []}}%%\n${FLOWCHART}`
      assert.equal((await draw(frontMatter, theme)).svg, svg)
      assert.equal((await draw(directive, theme)).svg, svg)
    }
  })

  it('removes javascript: links, also when the diagram asks for securityLevel loose', async () => {
    const hostile = `${FLOWCHART}\n  click A href "javascript:alert(1)"\n  click B call alert(1)`
    for (const source of [hostile, `%%{init: {"securityLevel": "loose"}}%%\n${hostile}`]) {
      const { svg } = await draw(source)
      assert.doesNotMatch(svg, /javascript:|<a\b|onclick/)
    }
  })

  it('shows HTML in labels as text', async () => {
    const { svg } = await draw(
      '---\nconfig:\n  securityLevel: loose\n  imageLabels: true\n  htmlLabels: true\n---\n' +
        'flowchart LR\n  A["<img src=x onerror=alert(1)>"] --> B["<script>alert(1)</script>"]',
    )
    assert.doesNotMatch(svg, /<(?:img|image|script|foreignObject)\b/)
  })

  it('loads no remote images', async () => {
    const { svg } = await draw(
      'flowchart LR\n  A@{ img: "https://example.com/a.png", label: "Node", w: 60, h: 60 }\n' +
        '  A --> B["<img src=\'https://example.com/b.png\'>"]\n' +
        '  B --> C["`![c](https://example.com/c.png)`"]\n  C --> D@{ img: "/api/d.png", w: 60, h: 60 }',
    )
    assert.doesNotMatch(svg, /href=|url\(|<img/)
    assert.match(svg, />Node</)
  })

  it('keeps images that are inline', async () => {
    const { svg } = await draw('flowchart LR\n  A@{ img: "data:image/png;base64,iVBORw0KGgo=", w: 60, h: 60 }')
    assert.match(svg, /<image href="data:image\/png;base64,iVBORw0KGgo="/)
  })

  it('opens links in a new tab without a referrer', async () => {
    const { svg } = await draw(
      `${FLOWCHART}\n  click A "https://example.com/?a=1&b=2" _self\n  click B "https://example.com/b" _blank`,
    )
    const links = svg.match(/<a\b[^>]*>/g) ?? []
    assert.equal(links.length, 2)
    for (const link of links) {
      assert.match(link, / target="_blank" rel="noreferrer">$/)
      assert.equal(link.match(/ (?:target|rel)=/g)?.length, 2)
    }
  })
})
