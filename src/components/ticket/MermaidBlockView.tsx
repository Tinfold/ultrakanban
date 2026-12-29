import { type Editor, NodeViewContent, NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react'
import { PencilIcon } from 'lucide-react'
import { type RefObject, useEffect, useRef, useState } from 'react'
import { CodeBlockCopyButton } from '@/components/common/CopyButton'
import { DiagramViewerButton } from '@/components/common/DiagramViewer'
import { DiagramError, DiagramImage } from '@/components/common/MermaidDiagram'
import { Button } from '@/components/ui/button'
import { useDiagram } from '@/hooks/use-diagram'

/** How long typing has to pause before the source is checked again. */
const CHECK_DELAY_MS = 500

/**
 * Whether the person is in the editor, rather than its cursor only resting where they left it (or at the start, in an
 * editor they haven't used). Moving on to a button of this block, or to another window, doesn't leave it.
 */
function useEditorFocus(editor: Editor, block: RefObject<HTMLElement | null>) {
  const [focused, setFocused] = useState(() => editor.isFocused)
  useEffect(() => {
    const { dom } = editor.view
    const onFocusIn = (event: FocusEvent) => {
      if (event.target === dom) setFocused(true)
    }
    const onFocusOut = (event: FocusEvent) => {
      if (document.activeElement === dom || block.current?.contains(event.relatedTarget as Node | null)) return
      setFocused(false)
    }
    dom.addEventListener('focusin', onFocusIn)
    dom.addEventListener('focusout', onFocusOut)
    return () => {
      dom.removeEventListener('focusin', onFocusIn)
      dom.removeEventListener('focusout', onFocusOut)
    }
  }, [editor, block])
  return focused
}

/** `source`, but while it is being edited only once typing pauses. */
function useSettledSource(source: string, editing: boolean) {
  const [settled, setSettled] = useState(source)
  if (!editing && settled !== source) setSettled(source)
  useEffect(() => {
    if (!editing) return
    const timer = setTimeout(() => setSettled(source), CHECK_DELAY_MS)
    return () => clearTimeout(timer)
  }, [source, editing])
  return editing ? settled : source
}

/**
 * Leaves the cursor where it is when the element is pressed: a press on the diagram would move it into the source, and
 * one on a button take the focus from the editor, both changing what is under the pointer before the click. A listener
 * of its own, as React's would run after ProseMirror's.
 */
function keepCursor(element: HTMLElement | null) {
  const onMouseDown = (event: MouseEvent) => event.preventDefault()
  element?.addEventListener('mousedown', onMouseDown)
  return () => element?.removeEventListener('mousedown', onMouseDown)
}

/**
 * A Mermaid code block: its diagram, or its source while the cursor is in it, and when there is no diagram to show.
 * Only a view: which of the two shows never touches the document, and the source stays mounted for ProseMirror.
 */
export function MermaidBlockView({ node, editor, getPos, selectionInside }: ReactNodeViewProps) {
  const block = useRef<HTMLDivElement>(null)
  const focused = useEditorFocus(editor, block)
  const editing = focused && selectionInside === true
  const source = node.textContent
  const settled = useSettledSource(source, editing)
  const result = useDiagram(settled.trim() ? settled : null)
  const diagram = !editing && result?.ok ? result : null

  const editSource = () => {
    const pos = getPos()
    if (pos !== undefined) editor.commands.focus(pos + 1)
  }

  return (
    <NodeViewWrapper ref={block} className="group/code relative">
      <pre className={diagram ? 'hidden' : undefined}>
        <NodeViewContent<'code'> as="code" className="language-mermaid" />
      </pre>
      <div ref={keepCursor} contentEditable={false}>
        {/* On touch screens the buttons always show, so they get a row of their own. */}
        {diagram && <DiagramImage diagram={diagram} className="pointer-coarse:pt-10" />}
        {result && !result.ok && <DiagramError error={result} className="mt-1.5" />}
        {diagram && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="Edit source"
            title="Edit source"
            className="absolute top-1.5 right-15.5 bg-background/80 opacity-0 backdrop-blur-sm transition-opacity group-hover/code:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
            onClick={editSource}
          >
            <PencilIcon />
          </Button>
        )}
        {diagram && (
          <DiagramViewerButton
            source={settled}
            className="absolute top-1.5 right-8.5 opacity-0 transition-opacity group-hover/code:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
          />
        )}
        <CodeBlockCopyButton getText={() => source} />
      </div>
    </NodeViewWrapper>
  )
}
