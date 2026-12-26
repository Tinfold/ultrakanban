import { useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import { around, project, type Rect } from '../../frame/camera'
import { DESKTOP } from '../../frame/sizes'
import { useCamera, useSafeArea } from '../../frame/use-camera'
import { APP_LAG, useFrameHandle } from '../../frame/use-frame-handle'
import { Callout, Caption, Chips, SceneShell, Terminal } from '../../kit'
import { useFrame, useTimeline } from '../../stage/clock'
import { beats, interpolate, readFrames } from '../../stage/motion'
import { color, motion, radius } from '../../stage/tokens'
import { BOARD, PERSON } from '../../story/ids'
import {
  AGENT,
  answer,
  CAMERA_ROOM,
  claimed,
  COLUMN_TOP,
  COMMAND,
  openingWorld,
  targets,
  topOf,
  useAgentApiOpened,
} from './shared'

/*
 * The long cut, 10 seconds. The board on the right, a terminal on the left: an agent types the call that takes the next
 * ticket, and the board answers on the beat at 4 s, as the card gets its agent and moves to In Progress. At 5 s the
 * scene cuts to the Agent API dialog (a frame of its own, opened while the scene loads), where the camera goes to the
 * copy button of the instructions. At 7.5 s the dialog steps back and dims, and the agents it works with come on.
 */

// 1. 0–5 s, the board and the terminal: the command is typed from frame 2 (a character a frame, so it is done at 4.2 s)
// and the answer comes on the beat at 4.5 s with the card's move, which rests for half a second before the cut. The
// camera comes in at 3 s.
const TYPED = 2
const ANSWER = beats(9)
const COLUMNS_IN = beats(6) - motion.punchIn.frames
/** The caption of the claim leaves before the cut. */
const CLAIM_CAPTION_UNTIL = beats(10) - motion.settle
// 2. 5–7.5 s, the dialog: the cut on the beat, then the camera on the instructions' copy button, landing at 6 s.
const CUT = beats(10)
const COPY_IN = beats(12) - motion.punchIn.frames
const CALLOUT = CUT + 2
const CALLOUT_UNTIL =
  CALLOUT + motion.draw.frames + motion.land + readFrames('paste this into any agent') + motion.exit.frames
const DIALOG_CAPTION = beats(13)
// 3. 7.5–10 s: the dialog steps back, landing at 7.5 s, and dims; the chips come one a beat from there.
const CHIPS = beats(15)
const STEP_BACK = CHIPS - motion.pullBack.frames

const DESKTOP_SCREEN = { x: 0, y: 0, ...DESKTOP } as const

export default function AnyAgentLong() {
  const frame = useFrame()
  const [world] = useState(openingWorld)
  const [reply] = useState(() => answer(world))
  const board = useFrameHandle('board')
  const dialog = useFrameHandle('dialog')
  useAgentApiOpened(dialog)

  const safe = useSafeArea()
  // Above the captions and their scrim: the terminal on the left, the board on the right, the dialog all across.
  const above = safe.height - CAMERA_ROOM.long
  const left: Rect = { x: safe.x, y: safe.y + (above - 470) / 2, width: 780, height: 470 }
  const right: Rect = { x: safe.x + 784, y: safe.y, width: safe.width - 784, height: above }
  const across: Rect = { ...safe, height: above }
  // The instructions' title bar and the first lines under it, as close as the copy button's callout has room for.
  const closeUp: Rect = { ...safe, width: 1300, height: above }
  const bar = dialog.rectInFrame(targets.instructions)

  const columns = around([board.rectInFrame(targets.todo), board.rectInFrame(targets.inProgress)])
  const boardCamera = useCamera('board', [
    { at: 0, to: 'wide', area: right },
    // The first cards of Todo and In Progress: the card, and where it is going.
    { at: COLUMNS_IN, to: columns ? topOf(columns, COLUMN_TOP) : 'wide', area: right },
  ])
  const dialogCamera = useCamera('dialog', [
    { at: 0, to: targets.dialog, area: across },
    { at: COPY_IN, to: bar ? { ...bar, height: 150 } : targets.instructions, area: closeUp },
    { at: STEP_BACK, to: targets.dialog, area: across },
  ])

  useTimeline([
    { at: COLUMNS_IN, run: () => playSound('whoosh') },
    { at: ANSWER - APP_LAG, run: () => board.update(claimed) },
    { at: ANSWER, run: () => playSound('slide-metal') },
    { at: CUT, run: () => playSound('hit') },
    { at: COPY_IN, run: () => playSound('whoosh') },
    { at: STEP_BACK, run: () => playSound('whoosh') },
  ])

  const copy = dialog.rect(targets.copy)
  const pane = project(dialogCamera, DESKTOP_SCREEN)
  const dimmed = interpolate(frame, [STEP_BACK, CHIPS], [0, 1], motion.pullBack)
  const frames = { world, actor: PERSON, route: `/b/${BOARD}` }
  return (
    <SceneShell
      scrim="bottom"
      caption={
        <>
          <Caption index={0} until={CLAIM_CAPTION_UNTIL} />
          <Caption index={1} from={DIALOG_CAPTION} />
        </>
      }
    >
      {/* The cut: the board and the terminal are there until it, the dialog from it. */}
      <div style={{ position: 'absolute', inset: 0, visibility: frame < CUT ? 'visible' : 'hidden' }}>
        <AppFrame id="board" {...DESKTOP} {...frames} camera={boardCamera} />
      </div>
      <div style={{ position: 'absolute', inset: 0, visibility: frame >= CUT ? 'visible' : 'hidden' }}>
        <AppFrame id="dialog" {...DESKTOP} {...frames} camera={dialogCamera} />
        <div
          style={{
            position: 'absolute',
            left: pane.x,
            top: pane.y,
            width: pane.width,
            height: pane.height,
            borderRadius: radius.md * dialogCamera.scale,
            background: color.dim.dark,
            opacity: dimmed,
          }}
        />
        {/* The dialog's text must not read through the chips. */}
        <div
          style={{
            position: 'absolute',
            left: pane.x,
            top: pane.y,
            width: pane.width,
            height: pane.height,
            borderRadius: radius.md * dialogCamera.scale,
            background: color.background.dark,
            opacity: 0.7 * dimmed,
          }}
        />
      </div>
      {frame < CUT && (
        <Terminal
          rect={left}
          title={AGENT}
          // The typing would be most of the second's sounds: the move's is the scene's.
          sound={false}
          lines={[
            { at: TYPED, type: COMMAND },
            { at: ANSWER, print: reply },
          ]}
        />
      )}
      {frame >= CUT && copy && (
        <Callout text="paste this into any agent" rect={copy} side="right" from={CALLOUT} until={CALLOUT_UNTIL} />
      )}
      <Chips
        items={['Claude Code', 'Codex', 'Gemini CLI', 'local models']}
        from={CHIPS}
        stagger={beats(1)}
        center={{ x: across.x + across.width / 2, y: across.y + across.height / 2 }}
      />
    </SceneShell>
  )
}
