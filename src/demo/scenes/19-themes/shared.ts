import type { Ticket } from '@shared/domain'
import type { Rect } from '../../frame/camera'
import type { Target } from '../../frame/targets'
import { useFrameHandle } from '../../frame/use-frame-handle'
import { useLayoutEffect } from 'react'
import { boardDetail } from '../../mock/builders'
import { withBoard, type DemoWorld } from '../../mock/world'
import { easeInOutCubic, interpolate } from '../../stage/motion'
import { space } from '../../stage/tokens'
import { BOARD, NUMBERS, TICKETS } from '../../story/ids'
import { columnId, storyWorld } from '../../story/world'

/*
 * What both cuts share: the world and its one change, the targets, the two frames' handles and the line's sweeps. The
 * scene shows the story at `working` twice, once dark and once light, with a diagonal line between them.
 */

/** The ids of the two frames. The camera is computed on the dark one and given to both. */
export const DARK = 'dark'
export const LIGHT = 'light'

export const openingWorld = (): DemoWorld => storyWorld('working')

/**
 * The card that moves in the long cut: #53 (the overdue proration bug) goes from the backlog to Todo, under the line's
 * middle on the wide board. Todo has room under its two cards, where In Progress would take it below the frame's edge.
 */
export const MOVING = { id: TICKETS.proration, number: NUMBERS.proration } as const

export const targets = {
  theme: { role: 'button', name: 'Theme' },
  dark: { role: 'menuitemradio', name: 'Dark' },
  menu: { role: 'menu' },
  header: 'header',
  card: { ticket: MOVING.number },
} as const satisfies Record<string, Target>

/** The stage px at the bottom of the safe area that the camera leaves to the captions and their scrim. */
export const CAMERA_ROOM = { long: space(31), short: space(36) } as const

/** Changes one ticket of the Lumen board, with everything the board counts worked out again. */
function changeTicket(world: DemoWorld, id: string, change: (ticket: Ticket) => Ticket): DemoWorld {
  const detail = world.boardDetails![BOARD]
  const ticket = detail.tickets.find((other) => other.id === id)
  if (!ticket) throw new Error(`19-themes: no ticket ${id}`)
  const changed = change(ticket)
  const rest = detail.tickets.filter((other) => other !== ticket)
  // A ticket that changes column goes to the bottom of its new one, so that the cards already there stay put.
  const tickets =
    changed.columnId === ticket.columnId ? detail.tickets.map((t) => (t === ticket ? changed : t)) : [...rest, changed]
  return withBoard(world, boardDetail({ ...detail, tickets }))
}

/** Maya moves the card on to the next column. */
export const moveOn = (world: DemoWorld) =>
  changeTicket(world, MOVING.id, (ticket) => ({ ...ticket, columnId: columnId(BOARD, 'Todo') }))

/**
 * Both frames, for what a person does: every update, hover and click goes to the two, so that their pictures differ in
 * nothing but the theme. `light` alone is for the light frame's own handle.
 */
export function useBothFrames() {
  const dark = useFrameHandle(DARK)
  const light = useFrameHandle(LIGHT)
  return {
    light,
    /** Where a target is on the stage: the same in both frames, which have one camera. */
    rect: (target: Target): Rect | null => light.rect(target),
    rectInFrame: (target: Target): Rect | null => dark.rectInFrame(target),
    update: (fn: (world: DemoWorld) => DemoWorld) => {
      dark.update(fn)
      light.update(fn)
    },
    hover: (target: Target) => {
      dark.hover(target)
      light.hover(target)
    },
    click: (target: Target) => {
      dark.click(target)
      light.click(target)
    },
  }
}

/** A sweep of the line: `split` from one value to another over some frames, eased in and out. */
export type Sweep = { at: number; to: number; frames: number }

/** Where the line is on a frame: 0 all dark, 1 all light. A pure function of the frame and the sweeps. */
export function splitAt(frame: number, start: number, sweeps: readonly Sweep[]): number {
  let split = start
  let from = start
  for (const { at, to, frames } of sweeps) {
    if (frame < at) break
    split = interpolate(frame, [at, at + frames], [from, to], { easing: easeInOutCubic })
    from = to
  }
  return split
}

/** The width of the theme menu (`w-36`) and how far it reaches below its button, with its three items, in app px. */
const MENU = { width: 144, below: 136 } as const

/**
 * The header's right end and the theme menu that opens under its button, in the frame's px: `theme` is the button and
 * `right` the frame's right edge. Measured before the menu opens, with room for it.
 */
export const menuShot = (theme: Rect, right: number, left = MENU.width * 2): Rect => ({
  x: theme.x + theme.width - left,
  y: 0,
  width: right - (theme.x + theme.width - left),
  height: theme.y + theme.height + MENU.below,
})

/**
 * Keeps a frame's window from hearing that it lost the focus. A frame's `click` moves the focus into its iframe, so a
 * click in one frame blurs the other's window, and the app's menus close on a blur of their window (Radix's `Menu`):
 * the dark frame's theme menu would close the moment the light one's opens, and the other way round. The frame doesn't keep
 * two frames' focus apart (a later ticket can); this finds the iframe by its `data-app-frame`.
 */
export function useNoBlur(id: string) {
  useLayoutEffect(() => {
    const window = document.querySelector<HTMLIFrameElement>(`[data-app-frame="${id}"] iframe`)?.contentWindow
    if (!window || guarded.has(window)) return
    guarded.add(window)
    window.addEventListener('blur', (event) => event.stopImmediatePropagation(), true)
  })
}

const guarded = new WeakSet<Window>()

/** How far the line leans off the vertical: from the upper left to the lower right. */
const ANGLE = (25 * Math.PI) / 180
const COS = Math.cos(ANGLE)
const SIN = Math.sin(ANGLE)
/** How far past the stage's corner the line goes at 0 and 1, so that its glow is off the picture too. */
const PAST = space(4)
/** How much farther than the stage the clipped polygon reaches. */
export const BEYOND = space(8)

/**
 * The line on a stage of `width` × `height` at `split`: the stage px with `x cos − y sin = c` are on it, those with
 * more are on its light side (the upper right). At 0 it is past the upper right corner, at 1 past the lower left one, and
 * at 0.5 it runs through the middle. Gives where it crosses the stage's top and bottom edges.
 */
export function lineAt(split: number, width: number, height: number) {
  const most = width * COS + PAST
  const least = -height * SIN - PAST
  const c = most - split * (most - least)
  const xAt = (y: number) => (c + y * SIN) / COS
  return { c, xAt, top: { x: xAt(0), y: 0 }, bottom: { x: xAt(height), y: height } }
}
