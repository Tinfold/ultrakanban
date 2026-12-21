import type { KeyboardEvent, MouseEvent } from 'react'
import { useSelection } from './selection-context'

/**
 * Opens a ticket on click or Enter, or selects it: ctrl/cmd-click and shift-click do, and once any ticket is selected a
 * plain click (or tap) does too.
 */
export function useTicketPress(ticketId: string, onOpen: (ticketId: string) => void) {
  const { selecting, isSelected, click } = useSelection()
  return {
    selecting,
    selected: isSelected(ticketId),
    onClick: (event: MouseEvent) => {
      if (event.shiftKey || event.metaKey || event.ctrlKey || selecting) {
        event.preventDefault()
        click(ticketId, event.shiftKey)
      } else onOpen(ticketId)
    },
    /** Returns whether it handled the key. */
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key !== 'Enter') return false
      if (selecting) click(ticketId, event.shiftKey)
      else onOpen(ticketId)
      return true
    },
  }
}
