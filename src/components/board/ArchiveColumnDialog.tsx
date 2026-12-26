import { plural } from '@/lib/format'
import type { Column } from '@shared/domain'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { useBoardContext } from './board-context'

interface ArchiveColumnDialogProps {
  column: Column
  /** The column's tickets that aren't archived yet. */
  count: number
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** Archives every ticket of a column: they go to the archived lane until they move to another column. */
export function ArchiveColumnDialog({ column, count, open, onOpenChange }: ArchiveColumnDialogProps) {
  const { actions } = useBoardContext()
  const tickets = plural(count, 'ticket')

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Archive all tickets in “${column.name}”?`}
      description={`${count === 1 ? 'This ticket goes' : `These ${tickets} go`} to the Archived lane, and agents no longer see ${count === 1 ? 'it' : 'them'} on the board. Drag a ticket back out of the lane to unarchive it.`}
      confirmLabel={`Archive ${tickets}`}
      onConfirm={() => void actions.archiveColumnTickets(column.id)}
    />
  )
}
