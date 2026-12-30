import { NodeViewContent, NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react'
import { CodeBlockCopyButton } from '@/components/common/CopyButton'
import { isMermaid } from './code-block-node'
import { MermaidBlockView } from './MermaidBlockView'

export function CodeBlockView(props: ReactNodeViewProps) {
  const { node } = props
  if (isMermaid(node)) return <MermaidBlockView {...props} />
  const language = node.attrs.language as string | null
  return (
    <NodeViewWrapper className="group/code relative">
      <pre>
        <NodeViewContent<'code'> as="code" className={language ? `language-${language}` : undefined} />
      </pre>
      <div contentEditable={false}>
        <CodeBlockCopyButton getText={() => node.textContent} />
      </div>
    </NodeViewWrapper>
  )
}
