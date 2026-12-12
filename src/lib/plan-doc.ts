import type { PlanAnchor, PlanComment } from '@shared/domain'

/** A piece of a plan's markdown that can be commented on: its text, and the lines it spans (1-based, inclusive). */
export interface DocBlock {
  startLine: number
  endLine: number
  text: string
  kind: 'heading' | 'list-item' | 'code' | 'table' | 'text'
}

const FENCE = /^\s{0,3}(`{3,}|~{3,})/
const HEADING = /^\s{0,3}#{1,6}\s/
const LIST_ITEM = /^\s{0,3}(?:[-*+]|\d{1,9}[.)])\s/
const TABLE_ROW = /^\s*\|/
const BLANK = /^\s*$/
const RULE = /^\s{0,3}(?:-\s*){3,}$|^\s{0,3}(?:\*\s*){3,}$|^\s{0,3}(?:_\s*){3,}$/

/**
 * Splits markdown into the blocks a person comments on: each heading, each top-level list item (with what is nested
 * in it), each code block and table, and each paragraph. Blank lines and rules are left out. Each block renders on its
 * own as it does in the whole document (an ordered list item alone keeps its number, as a list that starts there).
 */
export function splitBlocks(markdown: string): DocBlock[] {
  const lines = markdown.split('\n')
  const blocks: DocBlock[] = []
  let index = 0
  const push = (start: number, end: number, kind: DocBlock['kind']) =>
    blocks.push({ startLine: start + 1, endLine: end + 1, text: lines.slice(start, end + 1).join('\n'), kind })

  while (index < lines.length) {
    const line = lines[index]
    if (BLANK.test(line) || RULE.test(line)) {
      index++
      continue
    }
    const start = index
    const fence = FENCE.exec(line)
    if (fence) {
      const marker = fence[1]
      index++
      while (index < lines.length && !lines[index].trimStart().startsWith(marker)) index++
      push(start, Math.min(index, lines.length - 1), 'code')
      index++
      continue
    }
    if (HEADING.test(line)) {
      push(start, start, 'heading')
      index++
      continue
    }
    if (TABLE_ROW.test(line)) {
      while (index + 1 < lines.length && TABLE_ROW.test(lines[index + 1])) index++
      push(start, index, 'table')
      index++
      continue
    }
    if (LIST_ITEM.test(line)) {
      // The item goes on through its indented lines, and through blank lines followed by indented ones.
      let end = index
      let next = index + 1
      while (next < lines.length) {
        const candidate = lines[next]
        if (BLANK.test(candidate)) {
          let after = next
          while (after < lines.length && BLANK.test(lines[after])) after++
          if (after < lines.length && /^\s{2,}\S/.test(lines[after])) {
            next = after
            continue
          }
          break
        }
        if (LIST_ITEM.test(candidate) || HEADING.test(candidate) || FENCE.test(candidate) || RULE.test(candidate)) {
          // A fence or item indented under this one belongs to it.
          if (/^\s{2,}/.test(candidate)) {
            end = next
            next++
            continue
          }
          break
        }
        end = next
        next++
      }
      push(start, end, 'list-item')
      index = end + 1
      continue
    }
    while (
      index + 1 < lines.length &&
      !BLANK.test(lines[index + 1]) &&
      !HEADING.test(lines[index + 1]) &&
      !FENCE.test(lines[index + 1]) &&
      !LIST_ITEM.test(lines[index + 1]) &&
      !RULE.test(lines[index + 1])
    ) {
      index++
    }
    push(start, index, 'text')
    index++
  }
  return blocks
}

/** The lines of `markdown` an anchor covers. */
export const anchoredText = (markdown: string, anchor: Pick<PlanAnchor, 'startLine' | 'endLine'>) =>
  markdown
    .split('\n')
    .slice(anchor.startLine - 1, anchor.endLine)
    .join('\n')

/** The block a thread shows under: the last one its anchor overlaps, or null if it is past the document's end. */
export function blockFor(blocks: DocBlock[], anchor: Pick<PlanAnchor, 'startLine' | 'endLine'>): DocBlock | null {
  return blocks.findLast((block) => block.startLine <= anchor.endLine && block.endLine >= anchor.startLine) ?? null
}

export interface Thread {
  root: PlanComment
  replies: PlanComment[]
}

/** Comments as threads: each comment that starts one, with its replies, oldest first. */
export function threadsOf(comments: PlanComment[]): Thread[] {
  const threads = new Map<string, Thread>()
  for (const comment of comments) {
    if (!comment.parentId) threads.set(comment.id, { root: comment, replies: [] })
  }
  for (const comment of comments) {
    if (comment.parentId) threads.get(comment.parentId)?.replies.push(comment)
  }
  return [...threads.values()]
}

/**
 * Whether a thread is about an older revision than `revision`, where its lines may have moved: it says so, and shows
 * the text it quoted.
 */
export const isOutdated = (thread: Thread, revision: number) =>
  thread.root.revision !== null && thread.root.revision < revision && thread.root.anchor !== null

export type DiffLine = {
  kind: 'same' | 'added' | 'removed'
  text: string
  oldLine: number | null
  newLine: number | null
}

/**
 * The lines that differ between two texts, as a unified diff of every line (LCS). Plans are a few hundred lines, so
 * the quadratic table is fine; past `limit` lines each it gives up and shows all of `before` removed and `after` added.
 */
export function diffLines(before: string, after: string, limit = 2000): DiffLine[] {
  const a = before ? before.split('\n') : []
  const b = after ? after.split('\n') : []
  if (a.length > limit || b.length > limit) {
    return [
      ...a.map((text, i) => ({ kind: 'removed' as const, text, oldLine: i + 1, newLine: null })),
      ...b.map((text, i) => ({ kind: 'added' as const, text, oldLine: null, newLine: i + 1 })),
    ]
  }
  // lengths[i][j]: the longest common subsequence of a[i..] and b[j..].
  const lengths = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lengths[i][j] = a[i] === b[j] ? lengths[i + 1][j + 1] + 1 : Math.max(lengths[i + 1][j], lengths[i][j + 1])
    }
  }
  const lines: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      lines.push({ kind: 'same', text: a[i], oldLine: i + 1, newLine: j + 1 })
      i++
      j++
    } else if (i < a.length && (j === b.length || lengths[i + 1][j] >= lengths[i][j + 1])) {
      // Removed lines come before the lines added in their place.
      lines.push({ kind: 'removed', text: a[i], oldLine: i + 1, newLine: null })
      i++
    } else {
      lines.push({ kind: 'added', text: b[j], oldLine: null, newLine: j + 1 })
      j++
    }
  }
  return lines
}

/** A diff's changed lines with `context` unchanged lines around each change; null marks lines left out between. */
export function withContext(lines: DiffLine[], context = 3): Array<DiffLine | null> {
  const keep = new Uint8Array(lines.length)
  lines.forEach((line, index) => {
    if (line.kind === 'same') return
    for (let k = Math.max(0, index - context); k <= Math.min(lines.length - 1, index + context); k++) keep[k] = 1
  })
  const shown: Array<DiffLine | null> = []
  lines.forEach((line, index) => {
    if (keep[index]) shown.push(line)
    else if (shown.at(-1) !== null) shown.push(null)
  })
  return shown
}

/**
 * A comment as one line of plain text, for lists that show it truncated: what it quotes is left out (unless it is
 * all quote), and so are markdown's markers.
 */
export function summaryText(markdown: string): string {
  const lines = markdown.split('\n')
  const own = lines.filter((line) => !/^\s*>/.test(line))
  return (own.some((line) => line.trim()) ? own : lines)
    .map((line) =>
      line
        .replace(/^\s*(?:>\s*)*(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)?/, '')
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/(^|\W)(\*\*|__|~~|\*|_|`)(\S(?:.*?\S)?)\2(?!\w)/g, '$1$3'),
    )
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
}
