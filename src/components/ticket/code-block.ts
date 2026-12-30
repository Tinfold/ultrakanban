import type { Editor } from '@tiptap/core'
import { Selection, TextSelection } from '@tiptap/pm/state'
import { ReactNodeViewRenderer } from '@tiptap/react'
import { FencedCodeBlock, isMermaid } from './code-block-node'
import { CodeBlockView } from './CodeBlockView'

/**
 * Moves the cursor into the Mermaid block next to it, which then shows its source. The browser would skip the block,
 * as its text is hidden behind the diagram.
 */
function enterDiagram(editor: Editor, key: 'up' | 'down' | 'left' | 'right') {
  const { state, view } = editor
  const { selection } = state
  if (!(selection instanceof TextSelection) || !selection.empty || !view.endOfTextblock(key)) return false
  const { $from } = selection
  const forward = key === 'down' || key === 'right'
  const beside = state.doc.resolve(forward ? $from.after() : $from.before())
  const next = Selection.findFrom(beside, forward ? 1 : -1)
  if (!next || !isMermaid(next.$from.parent)) return false
  view.dispatch(state.tr.setSelection(next).scrollIntoView())
  return true
}

/** StarterKit's code block with a copy button, and Mermaid blocks shown as diagrams. */
export const CodeBlockWithCopy = FencedCodeBlock.extend({
  addNodeView() {
    return ReactNodeViewRenderer(CodeBlockView)
  },

  addKeyboardShortcuts() {
    const inherited = this.parent?.() ?? {}
    return {
      ...inherited,
      ArrowUp: (props) => enterDiagram(props.editor, 'up') || (inherited.ArrowUp?.(props) ?? false),
      ArrowDown: (props) => enterDiagram(props.editor, 'down') || (inherited.ArrowDown?.(props) ?? false),
      ArrowLeft: ({ editor }) => enterDiagram(editor, 'left'),
      ArrowRight: ({ editor }) => enterDiagram(editor, 'right'),
    }
  },
})
