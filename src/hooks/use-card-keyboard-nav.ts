import type { KeyboardEvent } from 'react'
import { ARCHIVED_LANE } from '@/lib/board-view'

const cardSelector = (ticketId: string) => `[data-ticket-id="${CSS.escape(ticketId)}"]`

/** Focuses a ticket's card; false when it isn't rendered. */
function focusCard(ticketId: string) {
  const card = document.querySelector<HTMLElement>(cardSelector(ticketId))
  card?.focus()
  return !!card
}

/**
 * Moving a card to another column re-parents its DOM node (once optimistically, again once the request
 * settles and the board refetches), which drops browser focus each time. Refocus on every DOM change in
 * that window instead of guessing how many renders it takes to settle.
 */
const focusCardAfterMove = (ticketId: string) => {
  const tryFocus = () => focusCard(ticketId)
  tryFocus()
  const observer = new MutationObserver(tryFocus)
  observer.observe(document.body, { childList: true, subtree: true })
  setTimeout(() => observer.disconnect(), 1000)
}

const ARROW_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']

/**
 * Arrow keys move focus between ticket cards, staying in the column on up/down and crossing columns
 * (landing near the same row) on left/right. Shift+left/right moves the focused card itself, the way
 * `/` and `c` already move focus and create a ticket without a modifier being free for them. The archived lane is one of
 * the columns here: moving a card into or out of it archives or unarchives it.
 */
export function useCardKeyboardNav(
  laneIds: string[],
  grouping: Record<string, string[]>,
  dropTicket: (ticketId: string, target: string) => void,
) {
  return (event: KeyboardEvent<HTMLElement>) => {
    if (!ARROW_KEYS.includes(event.key)) return
    const card = (event.target as HTMLElement).closest<HTMLElement>('[data-ticket-id]')
    if (!card) return
    const { ticketId, columnId } = card.dataset
    if (!ticketId || !columnId) return
    const columnIndex = laneIds.indexOf(columnId)
    const ids = grouping[columnId] ?? []
    const index = ids.indexOf(ticketId)
    event.preventDefault()

    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      const nextId = ids[event.key === 'ArrowUp' ? index - 1 : index + 1]
      if (nextId) focusCard(nextId)
      return
    }

    const step = event.key === 'ArrowLeft' ? -1 : 1
    const target = laneIds[columnIndex + step]
    if (!target) return
    if (event.shiftKey) {
      dropTicket(ticketId, target)
      focusCardAfterMove(ticketId)
      return
    }
    // The nearest row that is rendered: the archived lane lists only its first tickets, and none when folded.
    const focusIn = (laneId: string) => {
      const targetIds = grouping[laneId] ?? []
      for (let row = Math.min(Math.max(index, 0), targetIds.length - 1); row >= 0; row--)
        if (focusCard(targetIds[row])) return true
      return false
    }
    // An empty or folded archived lane isn't in the way of the column behind it.
    if (!focusIn(target) && target === ARCHIVED_LANE && laneIds[columnIndex + 2 * step])
      focusIn(laneIds[columnIndex + 2 * step])
  }
}
