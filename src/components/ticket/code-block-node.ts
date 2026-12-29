import { CodeBlock } from '@tiptap/extension-code-block'
import type { Node } from '@tiptap/pm/model'

/** Whether a node is a code block with a Mermaid diagram. Its language is all that follows the fence's backticks. */
export const isMermaid = (node: Node) =>
  node.type.name === 'codeBlock' && (node.attrs.language as string | null)?.split(/\s/)[0] === 'mermaid'

/** TipTap's code block, saved with a fence longer than any in the code, which would end the block early. */
export const FencedCodeBlock = CodeBlock.extend({
  renderMarkdown: (node, helpers) => {
    const code = node.content ? helpers.renderChildren(node.content) : ''
    const longest = Math.max(0, ...(code.match(/^ *`{3,}/gm) ?? []).map((run) => run.trim().length))
    const fence = '`'.repeat(Math.max(3, longest + 1))
    return `${fence}${(node.attrs?.language as string | null) ?? ''}\n${code}\n${fence}`
  },
})
