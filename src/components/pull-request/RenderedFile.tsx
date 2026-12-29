import { type ComponentProps, useMemo } from 'react'
import type { Components } from 'react-markdown'
import type { LocalPullRequestDetail, LocalPullRequestDiff } from '@shared/domain'
import { CodeBlock, Markdown } from '@/components/common/Markdown'
import { MermaidDiagram } from '@/components/common/MermaidDiagram'
import { useLocalPullRequestFile } from '@/hooks/queries'
import { collectDiagrams, diffDiagrams, frontMatterAsCode, normalizeText } from '@/lib/diagram-diff'
import { cn } from '@/lib/utils'

const LABEL_STYLES = {
  Before: 'bg-muted text-muted-foreground',
  After: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  Added: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400',
  Deleted: 'bg-red-500/15 text-red-700 dark:text-red-400',
} as const

function LabelledDiagram({ label, source }: { label: keyof typeof LABEL_STYLES; source: string }) {
  return (
    <figure className="grid min-w-0 content-start gap-1.5">
      <figcaption className={cn('w-fit rounded-full px-2 text-xs font-medium', LABEL_STYLES[label])}>
        {label}
      </figcaption>
      <MermaidDiagram source={source} />
    </figure>
  )
}

/** Both versions of a diagram, side by side where there is room. */
function ChangedDiagram({ before, after }: { before: string; after: string }) {
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <LabelledDiagram label="Before" source={before} />
      <LabelledDiagram label="After" source={after} />
    </div>
  )
}

interface Versions {
  /** The file's text on each side; null where it doesn't exist. */
  before: string | null
  after: string | null
}

/** A file that is one diagram. */
function RenderedDiagram({ before, after }: Versions) {
  if (before !== null && after !== null) {
    return before === after ? <MermaidDiagram source={after} /> : <ChangedDiagram before={before} after={after} />
  }
  if (after !== null) return <LabelledDiagram label="Added" source={after} />
  return before !== null && <LabelledDiagram label="Deleted" source={before} />
}

/** Whether a link or an image leads out of the repository; any other would lead into the app instead. */
const isExternal = (url: string | undefined) => !!url && /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(url)

const repositoryComponents: Components = {
  a: ({ node: _node, ...props }) =>
    isExternal(props.href) ? <a {...props} target="_blank" rel="noreferrer" /> : <span>{props.children}</span>,
  img: ({ node: _node, ...props }) =>
    isExternal(props.src) ? <img {...props} /> : <span>{props.alt || props.src}</span>,
}

/** A markdown file's new version, or a deleted file's old one, with what changed in its diagrams. */
function RenderedMarkdown({ before, after }: Versions) {
  const { text, components, removed } = useMemo(() => {
    const oldText = frontMatterAsCode(before ?? '')
    if (after === null) return { text: oldText, components: repositoryComponents, removed: [] }
    const text = frontMatterAsCode(after)
    const diff = diffDiagrams(collectDiagrams(oldText), collectDiagrams(text))
    const changed = new Map(diff.changed.map((pair) => [pair.after.line, pair]))
    const added = new Map(diff.added.map((block) => [block.line, block]))
    const components: Components = {
      ...repositoryComponents,
      pre: (props: ComponentProps<typeof CodeBlock> & { node?: { position?: { start: { line: number } } } }) => {
        const line = props.node?.position?.start.line ?? 0
        const pair = changed.get(line)
        if (pair) return <ChangedDiagram before={pair.before.source} after={pair.after.source} />
        const block = added.get(line)
        return block ? <LabelledDiagram label="Added" source={block.source} /> : <CodeBlock {...props} />
      },
    }
    return { text, components, removed: diff.removed }
  }, [before, after])

  return (
    <>
      {text.trim() ? (
        <Markdown components={components}>{text}</Markdown>
      ) : (
        <p className="text-muted-foreground">This file is empty.</p>
      )}
      {removed.length > 0 && (
        <section className="mt-6 grid gap-3 border-t pt-4">
          <h3>Removed diagrams</h3>
          {removed.map((block) => (
            <MermaidDiagram key={block.line} source={block.source} />
          ))}
        </section>
      )}
    </>
  )
}

interface RenderedFileProps {
  kind: 'markdown' | 'diagram'
  /** The file's path in the diff. */
  path: string
  pullRequest: LocalPullRequestDetail
  /** The commits the diff compares. */
  commits: Pick<LocalPullRequestDiff, 'baseSha' | 'headSha'>
}

/** A changed markdown or diagram file as it reads, rather than its diff. Reads the whole file when it is first shown. */
export function RenderedFile({ kind, path, pullRequest, commits }: RenderedFileProps) {
  const { data, error, isPending } = useLocalPullRequestFile(pullRequest.boardId, pullRequest.number, commits, path)
  if (isPending) return <p className="px-3 py-4 text-center text-sm text-muted-foreground">Loading the file…</p>
  if (error || !data) {
    return (
      <p role="alert" className="px-3 py-4 text-center text-sm text-destructive">
        {error?.message ?? "Couldn't load the file."}
      </p>
    )
  }

  const Rendered = kind === 'markdown' ? RenderedMarkdown : RenderedDiagram
  return (
    <div className="prose-ticket p-4">
      <Rendered
        before={data.before === null ? null : normalizeText(data.before)}
        after={data.after === null ? null : normalizeText(data.after)}
      />
    </div>
  )
}
