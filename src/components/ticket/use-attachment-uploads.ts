import { useCallback, useState } from 'react'
import { withinAttachmentLimit } from '@/lib/files'
import { useBoardContext } from '../board/board-context'

/** Upload state for one ticket, shared by the attachments section and the dialog's paste handler. */
export function useAttachmentUploads(ticketId: string) {
  const { actions } = useBoardContext()
  const [uploading, setUploading] = useState(0)

  const upload = useCallback(
    async (files: File[]) => {
      const supported = withinAttachmentLimit(files)
      if (!supported.length) return
      setUploading((count) => count + supported.length)
      await actions.uploadAttachments(ticketId, supported)
      setUploading((count) => count - supported.length)
    },
    [actions, ticketId],
  )

  return { uploading, upload }
}

export type AttachmentUploads = ReturnType<typeof useAttachmentUploads>
