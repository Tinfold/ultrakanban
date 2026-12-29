import { FileIcon, PaperclipIcon, XIcon } from 'lucide-react'
import { useCallback } from 'react'
import { isMediaAttachment } from '@shared/domain'
import { Button } from '@/components/ui/button'
import { formatBytes } from '@/lib/files'
import { cn } from '@/lib/utils'
import type { FilePickerState } from './use-file-picker'

function Preview({ file }: { file: File }) {
  const showImage = useCallback(
    (image: HTMLImageElement) => {
      const url = URL.createObjectURL(file)
      image.src = url
      return () => URL.revokeObjectURL(url)
    },
    [file],
  )
  return (
    <span className="grid size-9 shrink-0 place-items-center overflow-hidden rounded border bg-muted text-muted-foreground">
      {file.type.startsWith('image/') && isMediaAttachment(file.type) ? (
        <img ref={showImage} alt="" className="size-full object-cover" />
      ) : (
        <FileIcon className="size-4" />
      )}
    </span>
  )
}

/** The files chosen with `useFilePicker`, and a button to browse for more. */
export function FilePicker({ picker }: { picker: FilePickerState }) {
  const { files, dragging, disabled, browse, remove } = picker
  return (
    <div className="grid gap-2">
      {files.length > 0 && (
        <ul aria-label="Files to attach" className="grid gap-1.5">
          {files.map(({ id, file }) => (
            <li key={id} className="flex min-w-0 items-center gap-2.5 rounded-lg border p-1.5 text-sm">
              <Preview file={file} />
              <span className="min-w-0 flex-1 truncate" title={file.name}>
                {file.name}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{formatBytes(file.size)}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove ${file.name}`}
                disabled={disabled}
                onClick={() => remove(id)}
              >
                <XIcon />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        onClick={browse}
        disabled={disabled}
        className={cn(
          'flex items-center justify-center gap-2 rounded-lg border border-dashed px-3 py-3 text-sm text-muted-foreground transition-colors enabled:hover:border-foreground/30 enabled:hover:text-foreground disabled:opacity-50',
          dragging && 'border-ring bg-muted text-foreground',
        )}
      >
        <PaperclipIcon className="size-4 shrink-0" />
        {files.length ? 'Add more files' : 'Drop screenshots, logs or other files, paste, or browse'}
      </button>
    </div>
  )
}
