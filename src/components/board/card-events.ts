import type { SyntheticEvent } from 'react'

const stop = (event: SyntheticEvent) => event.stopPropagation()

/**
 * Keeps an element's clicks, presses and keys from its ticket card, so they neither open the ticket nor start a drag.
 * Events of portaled content (a popover, a dialog) bubble through React to the card too.
 */
export const stopCardEvents = { onClick: stop, onPointerDown: stop, onKeyDown: stop }
