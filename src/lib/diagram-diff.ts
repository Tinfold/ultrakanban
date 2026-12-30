import { fromMarkdown } from 'mdast-util-from-markdown'

type MarkdownNode = ReturnType<typeof fromMarkdown> | ReturnType<typeof fromMarkdown>['children'][number]

/** A fenced `mermaid` block of a markdown document. */
export interface DiagramBlock {
  source: string
  /** The line its fence opens on (1-based): the `node.position` of the `pre` that react-markdown makes of it. */
  line: number
}

/** What became of the diagrams of a document. One that is neither changed, added nor removed stayed as it was. */
export interface DiagramDiff {
  changed: { before: DiagramBlock; after: DiagramBlock }[]
  added: DiagramBlock[]
  removed: DiagramBlock[]
}

/** How a file is shown rendered: as markdown, or whole as one diagram. Null for a file that has only its source. */
export function renderedAs(path: string): 'markdown' | 'diagram' | null {
  if (/\.(?:md|markdown)$/i.test(path)) return 'markdown'
  return /\.(?:mmd|mermaid)$/i.test(path) ? 'diagram' : null
}

/** A file's text without a byte order mark and with `\n` line endings, so that neither makes two versions differ. */
export const normalizeText = (text: string) => text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')

/**
 * Turns a document's YAML front matter, which markdown would read as a rule and a heading, into a code block. Each line
 * stays on its line. The fence is longer than any in the YAML, so nothing in there closes it.
 */
export function frontMatterAsCode(markdown: string): string {
  const match = /^---[ \t]*\n((?:.*\n)*?)---[ \t]*(?=\n|$)/.exec(markdown)
  if (!match) return markdown
  const yaml = match[1]!
  const fence = '`'.repeat(Math.max(3, ...(yaml.match(/`+/g) ?? []).map((run) => run.length + 1)))
  return `${fence}yaml\n${yaml}${fence}${markdown.slice(match[0].length)}`
}

/** The document's `mermaid` blocks in order, also those in lists and quotes. */
export function collectDiagrams(markdown: string): DiagramBlock[] {
  const blocks: DiagramBlock[] = []
  const visit = (node: MarkdownNode) => {
    if (node.type === 'code' && node.lang === 'mermaid') {
      blocks.push({ source: node.value, line: node.position!.start.line })
    }
    if ('children' in node) node.children.forEach(visit)
  }
  visit(fromMarkdown(markdown))
  return blocks
}

/** The longest list of pairs of identical diagrams that are in the same order in both, as indexes into each. */
function matchIdentical(before: DiagramBlock[], after: DiagramBlock[]): [number, number][] {
  // lengths[i][j]: how many pairs `before` from i and `after` from j have.
  const lengths = Array.from({ length: before.length + 1 }, () => new Array<number>(after.length + 1).fill(0))
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      lengths[i]![j] =
        before[i]!.source === after[j]!.source
          ? lengths[i + 1]![j + 1]! + 1
          : Math.max(lengths[i + 1]![j]!, lengths[i]![j + 1]!)
    }
  }
  const pairs: [number, number][] = []
  for (let i = 0, j = 0; i < before.length && j < after.length;) {
    if (before[i]!.source === after[j]!.source) pairs.push([i++, j++])
    else if (lengths[i + 1]![j]! >= lengths[i]![j + 1]!) i++
    else j++
  }
  return pairs
}

/**
 * Compares the diagrams of two versions of a document. Identical ones are matched first, in order; what is left between
 * two matches is paired in order as changed, and the rest of it was added or removed. So of two diagrams that swapped
 * places one stays, and the other is removed in one place and added in the other.
 */
export function diffDiagrams(before: DiagramBlock[], after: DiagramBlock[]): DiagramDiff {
  const diff: DiagramDiff = { changed: [], added: [], removed: [] }
  let i = 0
  let j = 0
  for (const [nextI, nextJ] of [...matchIdentical(before, after), [before.length, after.length] as const]) {
    while (i < nextI && j < nextJ) diff.changed.push({ before: before[i++]!, after: after[j++]! })
    diff.removed.push(...before.slice(i, nextI))
    diff.added.push(...after.slice(j, nextJ))
    i = nextI + 1
    j = nextJ + 1
  }
  return diff
}
