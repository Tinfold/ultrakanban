import { useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import type { Rect } from '../../frame/camera'
import { DESKTOP } from '../../frame/sizes'
import { useCamera, useSafeArea } from '../../frame/use-camera'
import { APP_LAG, useFrameHandle } from '../../frame/use-frame-handle'
import { Callout, Caption, Cursor, SceneShell, Stamp } from '../../kit'
import { useFrame, useTimeline } from '../../stage/clock'
import { beats } from '../../stage/motion'
import { motion } from '../../stage/tokens'
import { PERSON } from '../../story/ids'
import {
  BOARD_ROUTE,
  CAMERA_ROOM,
  COMMENT,
  createdCount,
  ENGINE_LINE,
  landing,
  LEFT_OUT,
  LEFT_OUT_PLACE,
  makeHandlers,
  openingWorld,
  PLAN_ROUTE,
  revised,
  showPlus,
  targets,
  usePrepared,
} from './shared'

/*
 * The long cut, 14 seconds: Maya comments on a block of the plan's write-up and sends it as feedback, the agent's
 * revision 2 comes in and the Changes tab shows what it changed, she approves it leaving one ticket out, and on the board
 * the tickets land in Todo with their epics.
 */

// 1. 0–4.5 s: the punch-in onto the block lands at 1 s; the + at 1.5 s, the comment types itself, Add comment at 2.5 s;
// the camera glides to the header, Send feedback at 3.5 s and in its popover at 4 s.
const PUNCH_IN = beats(2) - motion.punchIn.frames
const PLUS = beats(3)
const TYPE_FROM = PLUS + 3
const TYPE_FRAMES = 22
const ADD = beats(5)
const SEND = beats(7)
const GLIDE = SEND - motion.glide.frames
const SENT = beats(8)
// 2. 4.5–8 s: revision 2 is in at 4.5 s as the camera pulls back; the Changes tab at 5.5 s, its punch-in at 6 s.
const REVISED = beats(9)
const PULL_BACK = REVISED + 1
const CHANGES = beats(11)
const CHANGES_IN = beats(12) - motion.punchIn.frames
// 3. 8–11 s: the glide to Approve, pressed at 8.5 s; the dialog's list at 9 s, one ticket out at 9.5 s, confirmed at 10.5 s.
const APPROVE = beats(17)
const TO_APPROVE = APPROVE - motion.glide.frames
const DIALOG_IN = beats(18) - motion.punchIn.frames
const UNCHECK = beats(19)
const CONFIRM = beats(21)
// 4. 11–14 s: the cut to the board on the beat at 11 s; the cards land at 11.5, 12 and 12.5 s, the stamp at 13 s.
const CUT = beats(22)
const LANDINGS = [beats(23), beats(24), beats(25)]
const STAMP = beats(26)

const LEFT = [LEFT_OUT.id]
const CREATED = createdCount(LEFT)
/** How many of the plan's cards are on the board after each landing. */
const SHOWN = [3, 6, CREATED]

/** Room under the block for the composer, in the app's px. */
const COMPOSER = 170
/** How much of the write-up's diff the Changes shot takes in under the tickets, in the app's px. */
const DIFF = 120
/** How much of Todo the board's first shot shows, from its top, in the app's px: its header and three cards. */
const TODO_TOP = 330
/** How much of the board the last shot shows, from the epic bar down, in the app's px. */
const BOARD_TOP = 470

/** The close-ups' scale: the write-up's 14 px text is 31 px. */
const CLOSE = 2.2

export default function PlanReviewLong() {
  const frame = useFrame()
  const [world] = useState(openingWorld)
  const [boardWorld] = useState(landing(LEFT, 0))
  const [handlers] = useState(() => makeHandlers(landing(LEFT, 0)))
  const app = useFrameHandle('app')
  const board = useFrameHandle('board')
  usePrepared(
    app,
    targets.block(ENGINE_LINE),
    () => app.scrollTo(targets.block(ENGINE_LINE)),
    () => true,
  )
  usePrepared(
    board,
    targets.closedPlans,
    () => board.click(targets.closedPlans),
    () => !!board.rectInFrame(targets.planCard),
  )
  const safe = useSafeArea()
  const above = { ...safe, height: safe.height - CAMERA_ROOM.long }
  const [plusAt, setPlusAt] = useState<Rect | null>(null)
  const [addAt, setAddAt] = useState<Rect | null>(null)
  const [sendAt, setSendAt] = useState<Rect | null>(null)
  const [sendInPopoverAt, setSendInPopoverAt] = useState<Rect | null>(null)
  const [changesAt, setChangesAt] = useState<Rect | null>(null)
  const [approveAt, setApproveAt] = useState<Rect | null>(null)
  const [rowAt, setRowAt] = useState<Rect | null>(null)
  const [confirmAt, setConfirmAt] = useState<Rect | null>(null)

  const block = app.rectInFrame(targets.block(ENGINE_LINE))
  const send = app.rectInFrame(targets.sendFeedback)
  const dialog = app.rectInFrame(targets.dialog)
  const list = app.rectInFrame('[role="dialog"] ul')
  const ticketChanges = app.rectInFrame(targets.ticketChanges)
  const epicBar = board.rectInFrame(targets.epicBar)
  const lane = board.rectInFrame(targets.plansLane)
  const todo = board.rectInFrame(targets.todo)
  const camera = useCamera('app', [
    { at: 0, to: 'wide' },
    {
      at: PUNCH_IN,
      to: block ? { ...block, height: block.height + COMPOSER } : targets.block(ENGINE_LINE),
      area: above,
      maxScale: CLOSE,
    },
    // The header's buttons and the popover that opens under them.
    { at: GLIDE, to: send ? { x: send.x - 260, y: 0, width: 520, height: 300 } : targets.sendFeedback, area: above },
    { at: PULL_BACK, to: 'wide', frames: beats(1) - 1 },
    // The tickets it adds and changes, and the top of the write-up's diff.
    {
      at: CHANGES_IN,
      to: ticketChanges ? { ...ticketChanges, height: ticketChanges.height + DIFF } : targets.ticketChanges,
      area: above,
    },
    // Back a step to the header's button, so that the approval dialog is a punch-in again.
    { at: TO_APPROVE, to: targets.approve, area: above, maxScale: 1.5 },
    {
      at: DIALOG_IN,
      to:
        list && dialog ? { ...dialog, y: list.y - 40, height: dialog.y + dialog.height - list.y + 40 } : targets.dialog,
      area: above,
    },
  ])
  const boardCamera = useCamera('board', [
    // The top of Todo, where the cards land: its count goes up as they come.
    { at: 0, to: todo ? { ...todo, height: TODO_TOP } : targets.todo, area: above, maxScale: CLOSE },
    // The epic bar, the plan in its lane with its progress, and Todo.
    {
      at: STAMP - motion.pullBack.frames,
      to: epicBar && lane && todo ? { ...epicBar, width: todo.x + todo.width - epicBar.x, height: BOARD_TOP } : 'wide',
      area: above,
    },
  ])

  useTimeline([
    { at: PUNCH_IN, run: () => playSound('whoosh') },
    { at: PLUS - beats(1), run: () => showPlus('app', ENGINE_LINE) },
    { at: PLUS - beats(0.5), run: () => setPlusAt(app.rect(targets.plus(ENGINE_LINE))) },
    { at: PLUS - APP_LAG, run: () => app.click(targets.plus(ENGINE_LINE)) },
    ...Array.from({ length: TYPE_FRAMES }, (_, i) => ({
      at: TYPE_FROM + i,
      run: () => app.type(targets.composer, COMMENT, Math.ceil(((i + 1) * COMMENT.length) / TYPE_FRAMES)),
    })),
    { at: TYPE_FROM + 3, run: () => playSound('type') },
    { at: TYPE_FROM + 15, run: () => playSound('type') },
    { at: ADD - beats(0.5), run: () => setAddAt(app.rect(targets.addComment)) },
    { at: ADD - APP_LAG, run: () => app.click(targets.addComment) },
    { at: ADD + motion.settle, run: () => showPlus('app', null) },
    { at: SEND - 2, run: () => setSendAt(app.rect(targets.sendFeedback)) },
    { at: SEND - APP_LAG, run: () => app.click(targets.sendFeedback) },
    { at: SENT - 4, run: () => setSendInPopoverAt(app.rect(targets.sendInPopover)) },
    { at: SENT - APP_LAG, run: () => app.click(targets.sendInPopover) },
    { at: REVISED - APP_LAG, run: () => app.update(revised) },
    { at: REVISED, run: () => playSound('pop') },
    { at: PULL_BACK, run: () => playSound('whoosh') },
    { at: CHANGES - beats(0.5), run: () => setChangesAt(app.rect(targets.changesTab)) },
    { at: CHANGES - APP_LAG, run: () => app.click(targets.changesTab) },
    { at: CHANGES_IN, run: () => playSound('whoosh') },
    { at: APPROVE - 2, run: () => setApproveAt(app.rect(targets.approve)) },
    { at: APPROVE - APP_LAG, run: () => app.click(targets.approve) },
    { at: DIALOG_IN, run: () => playSound('whoosh') },
    { at: UNCHECK - 4, run: () => setRowAt(app.rect(targets.row(LEFT_OUT_PLACE))) },
    { at: UNCHECK - APP_LAG, run: () => app.click(targets.row(LEFT_OUT_PLACE)) },
    { at: CONFIRM - beats(0.5), run: () => setConfirmAt(app.rect(targets.confirm)) },
    { at: CONFIRM - APP_LAG, run: () => app.click(targets.confirm) },
    { at: CUT, run: () => playSound('hit') },
    ...LANDINGS.map((at, i) => ({ at: at - APP_LAG, run: () => board.update(landing(LEFT, SHOWN[i])) })),
    ...LANDINGS.map((at) => ({ at, run: () => playSound('pop') })),
    { at: STAMP - motion.pullBack.frames, run: () => playSound('whoosh') },
  ])

  const path = [
    ...(plusAt ? [{ at: PLUS, to: plusAt, click: true }] : []),
    ...(addAt ? [{ at: ADD, to: addAt, click: true }] : []),
    ...(sendAt ? [{ at: SEND, to: sendAt, click: true }] : []),
    ...(sendInPopoverAt ? [{ at: SENT, to: sendInPopoverAt, click: true }] : []),
    ...(changesAt ? [{ at: CHANGES, to: changesAt, click: true }] : []),
    ...(approveAt ? [{ at: APPROVE, to: approveAt, click: true }] : []),
    ...(rowAt ? [{ at: UNCHECK, to: rowAt, click: true }] : []),
    ...(confirmAt ? [{ at: CONFIRM, to: confirmAt, click: true }] : []),
  ]
  const changes = app.rect(targets.ticketChanges)
  const cut = frame >= CUT
  return (
    <SceneShell
      scrim="bottom"
      caption={
        <>
          <Caption index={0} until={CHANGES} />
          <Caption index={1} from={APPROVE} />
        </>
      }
    >
      <div style={{ position: 'absolute', inset: 0, visibility: cut ? 'hidden' : 'visible' }}>
        <AppFrame
          id="app"
          {...DESKTOP}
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
      {changes && (
        <Callout
          text="a new revision, with what changed"
          rect={changes}
          side="top"
          from={CHANGES + 3}
          until={TO_APPROVE + 8}
        />
      )}
      <Stamp text={`${CREATED} tickets`} at={STAMP} />
    </SceneShell>
  )
}
