import { useLayoutEffect, useRef, useState } from 'react'
import type { Rect } from '../../frame/camera'
import type { Target } from '../../frame/targets'
import type { useFrameHandle } from '../../frame/use-frame-handle'
import { useLoading } from '../../stage/clock'
import { space } from '../../stage/tokens'
import { CLAIMED } from './story'

export { AGENT, answer, claimed, COMMAND, openingWorld } from './story'

/*
 * What both cuts share: the targets, the camera's room, and the hooks that open the Agent API dialog. The story (what
 * the agent sends, what the board answers, what changes) is in `story.ts`.
 */

export const targets = {
  /** The card the agent takes. */
  card: { ticket: CLAIMED.number },
  todo: 'section[aria-label="Todo"]',
  inProgress: 'section[aria-label="In Progress"]',
  boardActions: { role: 'button', name: 'Board actions' },
  agentApi: { role: 'menuitem', name: 'Agent API' },
  dialog: '[role="dialog"]',
  /** The title bar of the instructions' block, with its copy button at the right end, and the block under it. */
  instructions: { text: 'Agent instructions' },
  instructionsText: '[role="dialog"] pre',
  copy: { role: 'button', name: 'Copy Agent instructions' },
} as const satisfies Record<string, Target>

/** The stage px at the bottom of the safe area that the camera leaves to the captions and the scene's scrim. */
export const CAMERA_ROOM = { long: space(31), short: space(36) } as const

/** The top of a rectangle, `height` px of it. */
export const topOf = (rect: Rect, height: number): Rect => ({ ...rect, height: Math.min(rect.height, height) })

/** How much of the columns the camera shows from their tops, in the app's px: the header and the cards at the top. */
export const COLUMN_TOP = 380

type Handle = ReturnType<typeof useFrameHandle>

/**
 * Opens the board's Agent API dialog while the scene loads, with the clicks of a person (the board's menu, its item),
 * one at a time as each is on the page, and holds the scene at its frame 0 until the instructions are shown. The
 * handle re-renders the scene on every change of the app's page, so this needs no timer.
 */
export function useAgentApiOpened(app: Handle) {
  const [hold] = useState(() => {
    let resolve!: () => void
    const promise = new Promise<void>((onResolve) => (resolve = onResolve))
    return { promise, resolve }
  })
  useLoading(hold.promise)
  const step = useRef(0)
  useLayoutEffect(() => {
    const clicks = [targets.boardActions, targets.agentApi] as const
    if (step.current < clicks.length) {
      if (!app.rectInFrame(clicks[step.current])) return
      app.click(clicks[step.current])
      step.current++
    } else if (step.current === clicks.length && app.rectInFrame(targets.copy)) {
      step.current++
      hold.resolve()
    }
  })
}
