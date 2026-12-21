import { useLayoutEffect, useRef, useState } from 'react'
import { around, type Rect } from '../../frame/camera'
import type { Target } from '../../frame/targets'
import type { useFrameHandle } from '../../frame/use-frame-handle'
import { useLoading } from '../../stage/clock'
import { space } from '../../stage/tokens'
import { BOARD, PULL_REQUEST, TICKET } from './world'

export { BOARD, handlers, merge, openingWorld, TICKET } from './world'

/*
 * What both cuts of the scene share: the targets, the room the camera leaves to the captions, and the hook that opens
 * the board's settings while the scene loads. The world and its merge are in `world.ts`.
 */

/** The pull request page's two tabs, as a person's link goes to them. */
export const paths = {
  conversation: `/b/${BOARD}/pr/${PULL_REQUEST.number}`,
  files: `/b/${BOARD}/pr/${PULL_REQUEST.number}/files`,
} as const

export const targets = {
  boardActions: { role: 'button', name: 'Board actions' },
  boardSettings: { role: 'menuitem', name: 'Board settings' },
  pullRequestsTab: { role: 'tab', name: 'Pull requests' },
  dialog: '[role="dialog"]',
  /** The path field and the line under it that says what is there. */
  path: '#board-settings-repo',
  status: { text: 'Git repository found' },
  card: { ticket: TICKET.number },
  review: 'section[aria-label="Review"]',
  done: 'section[aria-label="Done"]',
  /** The pull request page: its title, the first file's diff and the comment under it. */
  title: 'main h1',
  tabs: 'nav[aria-label="Pull request"]',
  diff: 'section[id^="file-"]',
  /** The conversation: the comment, and the bar with Merge in it. */
  comment: '[id^="comment-"]',
  mergeText: { text: "in the board's local repository" },
  merge: { role: 'button', name: 'Merge pull request' },
  close: { role: 'button', name: 'Close pull request' },
  /** The comment form under the merge bar. */
  form: 'textarea',
  merged: { text: 'merged this pull request' },
} as const satisfies Record<string, Target>

/** The stage px at the bottom of the safe area that the camera leaves to the captions and the scene's scrim. */
export const CAMERA_ROOM = { long: space(31), short: space(36) } as const

type Handle = ReturnType<typeof useFrameHandle>

/**
 * Opens the board's settings on their Pull requests section while the scene loads, with the clicks of a person (the
 * menu, its item, the section's tab), one at a time as each is on the page, and holds the scene at its frame 0 until
 * the path's status line ("Git repository found on main") is shown. The handle re-renders the scene on every change of
 * the app's page, so this needs no timer.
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
    const clicks = [targets.boardActions, targets.boardSettings, targets.pullRequestsTab] as const
    if (step.current < clicks.length) {
      if (!app.rectInFrame(clicks[step.current])) return
      app.click(clicks[step.current])
      step.current++
    } else if (step.current === clicks.length && app.rectInFrame(targets.status)) {
      step.current++
      hold.resolve()
    }
  })
}

/** A rectangle with `by` more of room on each side (the camera frames what it is given, to the pixel). */
export const grown = (rect: Rect, by: number): Rect => ({
  x: rect.x - by,
  y: rect.y - by,
  width: rect.width + 2 * by,
  height: rect.height + 2 * by,
})

/** The merge bar of the conversation: its text and its buttons (frame's px), with a little room around. */
export function mergeBar(app: Handle, by = 16): Rect | null {
  const box = around([app.rectInFrame(targets.mergeText), app.rectInFrame(targets.merge)])
  return box && grown({ ...box, x: box.x - 44, width: box.width + 44 }, by)
}

/** How much of the page's width a close shot of the diff and the comment takes, in the app's px: where its text is. */
const TEXT_WIDTH = 780

/** The first file's diff, from its left edge as far as its text goes (frame's px). */
export function diffShot(app: Handle): Rect | null {
  const diff = app.rectInFrame(targets.diff)
  return diff && { ...diff, width: Math.min(diff.width, TEXT_WIDTH) }
}

/** The conversation from under its tabs to the end of the comment, from the left of the page (frame's px). */
export function commentShot(app: Handle): Rect | null {
  const tabs = app.rectInFrame(targets.tabs)
  const comment = app.rectInFrame(targets.comment)
  if (!tabs || !comment) return null
  const top = tabs.y + tabs.height + 16
  return { x: tabs.x, y: top, width: TEXT_WIDTH, height: comment.y + comment.height - top }
}

/** The board's Review and Done columns from their tops, a header and two cards (frame's px). */
export function columnsShot(app: Handle): Rect | null {
  const both = around([app.rectInFrame(targets.review), app.rectInFrame(targets.done)])
  return both && { ...both, height: Math.min(both.height, 330) }
}

/** The top of the pull request page: its title, its tabs and the start of the diff (frame's px). */
export function pageShot(app: Handle): Rect | null {
  const head = around([app.rectInFrame(targets.title), app.rectInFrame(targets.tabs)])
  return head && { ...head, height: head.height + 250 }
}

/** The merged bar of the conversation: its icon and its line, "Maya merged this pull request" (frame's px). */
export function mergedBar(app: Handle): Rect | null {
  const line = app.rectInFrame(targets.merged)
  return line && grown({ x: line.x - 52, y: line.y, width: line.width + 52, height: line.height }, 4)
}
