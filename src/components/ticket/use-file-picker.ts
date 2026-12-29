import { type ClipboardEvent, type DragEvent, useState } from 'react'
import { pickFiles, withinAttachmentLimit } from '@/lib/files'

/** A chosen file. The id tells files apart: pasted screenshots are all called `image.png`. */
export interface PickedFile {
  id: string
  file: File
}

/**
 * Files chosen in a form to be uploaded once it is submitted. Spread `targetProps` on the form to take dropped and
 * pasted files, and show them with `FilePicker`.
 */
export function useFilePicker({ disabled = false } = {}) {
  const [files, setFiles] = useState<PickedFile[]>([])
  const [dragging, setDragging] = useState(false)

  const add = (chosen: File[]) => {
    const added = withinAttachmentLimit(chosen).map((file) => ({ id: crypto.randomUUID(), file }))
    if (added.length) setFiles((current) => [...current, ...added])
  }

  const targetProps = {
    onDragOver: (event: DragEvent) => {
      if (!event.dataTransfer.types.includes('Files')) return
      event.preventDefault()
      setDragging(!disabled)
    },
    onDragLeave: (event: DragEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false)
    },
    onDrop: (event: DragEvent) => {
      if (!event.dataTransfer.types.includes('Files')) return
      event.preventDefault()
      setDragging(false)
      if (!disabled) add([...event.dataTransfer.files])
    },
    onPaste: (event: ClipboardEvent) => {
      const { files: pasted, types } = event.clipboardData
      // Text copied from an office app comes with a picture of itself; that is still text.
      if (!pasted.length || (types.includes('text/plain') && types.includes('text/html'))) return
      event.preventDefault()
      if (!disabled) add([...pasted])
    },
  }

  return {
    files,
    dragging,
    disabled,
    targetProps,
    browse: async () => add(await pickFiles('', { multiple: true })),
    remove: (id: string) => setFiles((current) => current.filter((picked) => picked.id !== id)),
  }
}

export type FilePickerState = ReturnType<typeof useFilePicker>
