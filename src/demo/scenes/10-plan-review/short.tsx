import { useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import type { Rect } from '../../frame/camera'
import { DESKTOP, PHONE } from '../../frame/sizes'
import { useCamera, useSafeArea } from '../../frame/use-camera'
import { APP_LAG, useFrameHandle } from '../../frame/use-frame-handle'
import { Caption, Cursor, SceneShell, Stamp } from '../../kit'
import { useFrame, useTimeline } from '../../stage/clock'
import { beats } from '../../stage/motion'
import { motion } from '../../stage/tokens'
import { PERSON } from '../../story/ids'
import { BOARD_ROUTE, CAMERA_ROOM, createdCount, landing, makeHandlers, PLAN_ROUTE, revised, targets } from './shared'

/*
 * The short cut, 4 seconds: revision 2 of the plan on a phone, close on its Approve button; the cursor presses it at
 * 0.5 s, the camera pulls back to the dialog, and the cursor confirms it at 1.5 s. A hard cut on the bar line at 2 s to
 * the board, close on Todo: the tickets land two a beat, the count of Todo going up with them, the camera pulls back as
 * the column fills, and the stamp gives their number.
 */

const APPROVE = beats(1)
const DIALOG_IN = beats(2) - motion.punchIn.frames
const CONFIRM = beats(3)
const CUT = beats(4)
/** The cut shows the first cards landing; two more a beat after it, the stamp with the last ones. */
const LANDINGS = [CUT, beats(5), beats(6), beats(7)]
const STAMP = beats(7)

const CREATED = createdCount([])
const SHOWN = [3, 5, 7, CREATED]

/** How much of Todo the board's shot shows, from its top, in the app's px: its header and three cards. */
const TODO_TOP = 400
/** The camera pulls back to show more of Todo as it fills, landing on the beat before the stamp. */
const TODO_MORE = 560
const PULL_BACK = beats(6) - motion.pullBack.frames
/** How close the first shot is on the Approve button, so that the move to the dialog is a zoom you see. */
const APPROVE_CLOSE = 2.6

export default function PlanReviewShort() {
  const frame = useFrame()
  const [world] = useState(revised)
  const [boardWorld] = useState(landing([], 0))
  const [handlers] = useState(() => makeHandlers(() => landing([], 0)()))
  const app = useFrameHandle('app')
  const board = useFrameHandle('board')
  const safe = useSafeArea()
  const above = { ...safe, height: safe.height - CAMERA_ROOM.short }
  const [approveAt, setApproveAt] = useState<Rect | null>(null)
  const [confirmAt, setConfirmAt] = useState<Rect | null>(null)

  const dialog = app.rectInFrame(targets.dialog)
  const list = app.rectInFrame('[role="dialog"] ul')
  const todo = board.rectInFrame(targets.todo)
  const camera = useCamera('app', [
    { at: 0, to: targets.approve, area: above, maxScale: APPROVE_CLOSE },
    // The dialog's list of tickets and its buttons.
    {
      at: DIALOG_IN,
      to:
        list && dialog ? { ...dialog, y: list.y - 40, height: dialog.y + dialog.height - list.y + 40 } : targets.dialog,
      area: above,
    },
  ])
  const boardCamera = useCamera('board', [
    { at: 0, to: todo ? { ...todo, height: TODO_TOP } : targets.todo, area: above },
    { at: PULL_BACK, to: todo ? { ...todo, height: TODO_MORE } : targets.todo, area: above },
  ])

  useTimeline([
    { at: APPROVE - beats(0.5), run: () => setApproveAt(app.rect(targets.approve)) },
    { at: APPROVE - APP_LAG, run: () => app.click(targets.approve) },
    { at: DIALOG_IN, run: () => playSound('whoosh') },
    { at: CONFIRM - beats(0.5), run: () => setConfirmAt(app.rect(targets.confirm)) },
    { at: CONFIRM - APP_LAG, run: () => app.click(targets.confirm) },
    { at: CUT, run: () => playSound('hit') },
    ...LANDINGS.map((at, i) => ({ at: at - APP_LAG, run: () => board.update(landing([], SHOWN[i])) })),
    // The cut has its hit, and the last cards land with the stamp's slam.
    ...LANDINGS.slice(1, -1).map((at) => ({ at, run: () => playSound('pop') })),
  ])

  const cut = frame >= CUT
  const path = [
    ...(approveAt ? [{ at: APPROVE, to: approveAt, click: true }] : []),
    ...(confirmAt ? [{ at: CONFIRM, to: confirmAt, click: true }] : []),
  ]
  return (
    <SceneShell scrim="bottom" caption={<Caption index={0} />}>
      <div style={{ position: 'absolute', inset: 0, visibility: cut ? 'hidden' : 'visible' }}>
        <AppFrame
          id="app"
          {...PHONE}
          world={world}
          handlers={handlers}
          route={PLAN_ROUTE}
          actor={PERSON}
          camera={camera}
        />
      </div>
      <div style={{ position: 'absolute', inset: 0, visibility: cut ? 'visible' : 'hidden' }}>
        <AppFrame id="board" {...DESKTOP} world={boardWorld} route={BOARD_ROUTE} actor={PERSON} camera={boardCamera} />
      </div>
      {!cut && path.length > 0 && <Cursor path={path} until={CUT} />}
      <Stamp text={`${CREATED} tickets`} at={STAMP} />
    </SceneShell>
  )
}
