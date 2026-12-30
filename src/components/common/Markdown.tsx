import { type ComponentProps, isValidElement, type ReactNode, useRef } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { cn } from '@/lib/utils'
import { CodeBlockCopyButton } from './CopyButton'
import { MermaidDiagram } from './MermaidDiagram'

/** The source of a fenced `mermaid` block, from the `code` element in its `pre`; null for any other block. */
function mermaidSource(children: ReactNode): string | null {
  if (!isValidElement<ComponentProps<'code'>>(children)) return null
  const { className, children: code } = children.props
  if (typeof code !== 'string' || !className?.split(' ').includes('language-mermaid')) return null
  return code.replace(/\n$/, '')
}

/** A fenced code block: a `mermaid` one as its diagram, any other with a copy button. */
export function CodeBlock({ node: _node, ...props }: ComponentProps<'pre'> & { node?: unknown }) {
  const ref = useRef<HTMLPreElement>(null)
  const diagram = mermaidSource(props.children)
  if (diagram !== null) return <MermaidDiagram source={diagram} />
  return (
    <div className="group/code relative">
      <pre ref={ref} {...props} />
      <CodeBlockCopyButton getText={() => ref.current?.textContent?.replace(/\n$/, '') ?? ''} />
    </div>
  )
}

const defaultComponents: Components = {
  a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noreferrer" />,
  pre: CodeBlock,
}

export function Markdown({
  children,
  className,
  components,
}: {
  children: string
  className?: string
  /** Replace how elements are drawn here. Keep the object between renders: a new one draws everything anew. */
  components?: Components
}) {
  return (
    <div className={cn('prose-ticket', className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={components ? { ...defaultComponents, ...components } : defaultComponents}
      >
        {children}
      </ReactMarkdown>
    </div>
  )
}
