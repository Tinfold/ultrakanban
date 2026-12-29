import { Placeholder } from '@tiptap/extensions'
import { Markdown } from '@tiptap/markdown'
import { type Editor, EditorContent, Extension, InputRule, useEditor } from '@tiptap/react'
import { useEffect, useRef } from 'react'
import { cn } from '@/lib/utils'
import { CodeBlockWithCopy } from './code-block'
import { descriptionContent } from './description-extensions'
import { EditorToolbar } from './EditorToolbar'

/** Typing `[ ] ` or `[x] ` at the start of a bullet item (or paragraph) turns it into a checklist item. */
const ChecklistShortcut = Extension.create({
  name: 'checklistShortcut',
  addInputRules() {
    return [
      new InputRule({
        find: /^\[([ xX]?)\]\s$/,
        handler: ({ range, match, chain }) => {
          chain()
            .deleteRange(range)
            .toggleTaskList()
            .updateAttributes('taskItem', { checked: match[1].toLowerCase() === 'x' })
            .run()
        },
      }),
    ]
  },
})

/** The editor's text, without the empty paragraph TipTap keeps after a block at the end, to click into. */
const markdownOf = (editor: Editor) => editor.getMarkdown().replace(/\n+$/, '')

interface DescriptionEditorProps {
  /** Markdown. */
  value: string
  onChange: (markdown: string) => void
  onBlur?: () => void
  /** Called whenever the editor shows `value`, rather than unsaved edits. */
  onSync?: (markdown: string) => void
  /** Whether the editor's text has edits that aren't saved yet: changes to `value` don't replace them meanwhile. */
  hasUnsavedEdits?: () => boolean
  className?: string
}

/** WYSIWYG markdown editor: supports markdown shortcuts (`# `, `- [ ] `, `**bold**`, ```) and pasting markdown. */
export function DescriptionEditor({
  value,
  onChange,
  onBlur,
  onSync,
  hasUnsavedEdits,
  className,
}: DescriptionEditorProps) {
  // What the editor last held: TipTap adds that empty paragraph on the first click, which is no edit to save.
  const lastMarkdown = useRef<string>(null)
  const editor = useEditor({
    extensions: [
      ...descriptionContent(CodeBlockWithCopy),
      ChecklistShortcut,
      Placeholder.configure({ placeholder: 'Add a description…' }),
      Markdown,
    ],
    content: value,
    contentType: 'markdown',
    autofocus: false,
    shouldRerenderOnTransaction: false,
    editorProps: { attributes: { class: 'prose-ticket min-h-28 px-3 py-2.5 text-base outline-none md:text-sm' } },
    onUpdate: ({ editor }) => {
      const markdown = markdownOf(editor)
      if (markdown === lastMarkdown.current) return
      lastMarkdown.current = markdown
      onChange(markdown)
    },
    onBlur: () => onBlur?.(),
  })

  // Apply changes made elsewhere (other tabs, agents) unless the user is editing or has edits that aren't saved.
  const onSyncRef = useRef(onSync)
  const hasUnsavedEditsRef = useRef(hasUnsavedEdits)
  useEffect(() => {
    onSyncRef.current = onSync
    hasUnsavedEditsRef.current = hasUnsavedEdits
  })
  useEffect(() => {
    // Effects can run again for an editor TipTap has destroyed; its replacement runs them too.
    if (editor.isDestroyed || hasUnsavedEditsRef.current?.()) return
    lastMarkdown.current = markdownOf(editor)
    if (lastMarkdown.current !== value) {
      if (editor.isFocused) return
      editor.commands.setContent(value, { contentType: 'markdown', emitUpdate: false })
      lastMarkdown.current = markdownOf(editor)
    }
    onSyncRef.current?.(value)
  }, [editor, value])

  return (
    <div
      className={cn(
        'group/editor rounded-lg border border-transparent transition-colors focus-within:border-border hover:border-border/70',
        className,
      )}
    >
      <EditorToolbar editor={editor} />
      <EditorContent editor={editor} />
    </div>
  )
}
