import { useLayoutEffect, useRef, useState } from 'react'
import type { Target } from '../../frame/targets'
import type { useFrameHandle } from '../../frame/use-frame-handle'
import { useLoading } from '../../stage/clock'
import { space } from '../../stage/tokens'

export { banners, openingWorld } from './wording'

/*
 * What both cuts of the scene share: the targets and the hooks that open the settings. The world and the banners'
 * wording are in `wording.ts`.
 */

export const targets = {
  boardActions: { role: 'button', name: 'Board actions' },
  boardSettings: { role: 'menuitem', name: 'Board settings' },
  notificationsTab: { role: 'tab', name: 'Notifications' },
  dialog: '[role="dialog"]',
  /** The "Notify at" field, with its label above it and its hint under it. */
  field: '#board-settings-notify',
  label: { text: 'Notify at' },
  hint: { text: 'Takes an ntfy topic' },
  /** The Notifications section: its title, its description and the field. */
  section: '[role="dialog"] [data-section="notifications"]',
} as const satisfies Record<string, Target>

/** The stage px at the bottom of the safe area that the camera leaves to the captions and the scene's scrim. */
export const CAMERA_ROOM = { long: space(31), short: space(36) } as const

type Handle = ReturnType<typeof useFrameHandle>

/**
 * Opens the board's settings on their Notifications section while the scene loads, with the clicks of a person (the
 * menu, its item, the section's tab), one at a time as each is on the page, and holds the scene at its frame 0 until
 * the "Notify at" field is shown. The handle re-renders the scene on every change of the app's page, so this needs no
 * timer.
 */
export function useSettingsOpened(app: Handle) {
  const [hold] = useState(() => {
    let resolve!: () => void
    const promise = new Promise<void>((onResolve) => (resolve = onResolve))
    return { promise, resolve }
  })
  useLoading(hold.promise)
  const step = useRef(0)
  useLayoutEffect(() => {
    const clicks = [targets.boardActions, targets.boardSettings, targets.notificationsTab] as const
    if (step.current < clicks.length) {
      if (!app.rectInFrame(clicks[step.current])) return
      app.click(clicks[step.current])
      step.current++
    } else if (step.current === clicks.length && app.rectInFrame(targets.field)) {
      step.current++
      hold.resolve()
    }
  })
}
