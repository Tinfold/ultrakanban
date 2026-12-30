import { TaskItem, TaskList } from '@tiptap/extension-list'
import { StarterKit } from '@tiptap/starter-kit'
import type { FencedCodeBlock } from './code-block-node'
import { NumberedList } from './ordered-list'

/**
 * What a description can contain, and how it is read from and written to markdown. The code block is passed in, so that
 * the tests can do without its view.
 */
export const descriptionContent = (codeBlock: typeof FencedCodeBlock) => [
  StarterKit.configure({
    link: { openOnClick: false, autolink: true, defaultProtocol: 'https' },
    codeBlock: false,
    orderedList: false,
  }),
  codeBlock,
  NumberedList,
  TaskList,
  TaskItem.configure({ nested: true }),
]
