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

/** Archives every ticket of a column: the board leaves them out until they move to another column. */
export function ArchiveColumnDialog({ column, count, open, onOpenChange }: ArchiveColumnDialogProps) {
  const { actions } = useBoardContext()
  const tickets = plural(count, 'ticket')

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Archive all tickets in “${column.name}”?`}
      description={`The board will hide ${count === 1 ? 'this ticket' : `these ${tickets}`} unless you show archived tickets; search still finds them. Moving a ticket to another column unarchives it.`}
      confirmLabel={`Archive ${tickets}`}
      onConfirm={() => void actions.archiveColumnTickets(column.id)}
    />
  )
}
