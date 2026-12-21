import { useRef, useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import { around, type Rect } from '../../frame/camera'
import { DESKTOP } from '../../frame/sizes'
import { useCamera, useSafeArea } from '../../frame/use-camera'
import { APP_LAG, useFrameHandle } from '../../frame/use-frame-handle'
import { Callout, Caption, Chips, Cursor, SceneShell } from '../../kit'
import { useFrame, useTimeline } from '../../stage/clock'
import { beats, interpolate } from '../../stage/motion'
import { motion } from '../../stage/tokens'
import { BOARD, NUMBERS, PERSON } from '../../story/ids'
import {
  CAMERA_ROOM,
  handlers,
  NEW_NUMBER,
  NEW_TITLE,
  openingWorld,
  SEARCH,
  targets,
  toInProgress,
  topOf,
} from './shared'

/*
 * The long cut, 10 seconds: a ticket is typed into the app's own dialog and created, a cursor takes it to In
 * Progress, the camera stops on one rich card, and the search finds the tickets about sync. Only the move to In
 * Progress is a world update (a drag, which the film doesn't script); the rest is the app answering keys.
 */

// 1. 0–3 s: `c` on the beat at 0.5 s, the camera on the dialog by 1 s, the title typed, ⌘↵ on the bar line at 2 s.
const OPEN = beats(1)
const TO_DIALOG = beats(2) - motion.punchIn.frames
const TYPE_FROM = beats(2)
const TYPE_FRAMES = 26
const CREATE = beats(4)
/**
 * The ticket's own dialog opens over the board once the new-ticket dialog has closed; a person closes it. Its code is
 * loaded when it opens, so it comes a number of frames after the create that depends on the computer: it is closed on
 * the first frame it is there, from this one on.
 */
const CLOSE_TICKET = CREATE + 3
/** The ticket dialog, by its activity, which the new-ticket dialog doesn't have. */
const TICKET_DIALOG = '[role="dialog"] section[aria-labelledby="activity-heading"]'
// 2. 3–5.5 s: the camera pulls back to the board, the cursor picks the card (3 s) and takes it to In Progress (4 s).
const TO_BOARD = beats(6) - motion.pullBack.frames
const PICK = beats(6)
const MOVE = beats(8)
/** The punch-in onto In Progress, landing as the card does. */
const TO_COLUMN = MOVE - motion.punchIn.frames
// 3. 5.5–8 s: the camera on the rich card, landing at 5 s; its four callouts, two at a time.
const TO_CARD = beats(10) - motion.punchIn.frames
const CARD = beats(10)
const READ = 34
const CALLOUTS = [
  { target: targets.priority, text: 'Priority', side: 'left', from: CARD - 9 },
  { target: targets.tag, text: 'Tag', side: 'right', from: CARD - 3 },
  { target: targets.due, text: 'Overdue', side: 'left', from: CARD + 33 },
  { target: targets.epic, text: 'Epic', side: 'left', from: CARD + 39 },
] as const
// 4. 8–10 s: `/` on the beat at 8 s, the camera back on the toolbar and the board, "sync" typed from 8.5 s.
const SLASH = beats(16)
const TO_SEARCH = SLASH + 1
const SEARCHING = beats(17)
const SECOND_CAPTION = beats(14) + 10

/** The dialog's close-up: its 672 px leave room beside it for the key's chip. */
const DIALOG_SCALE = 1.8

/** How much of the columns the board shots show at most, from their tops in the app's px. */
const COLUMN_TOP = 360

/**
 * The part of the app that the close-up of In Progress shows: 720 px wide, with the column near its right edge but
 * not past the app's own right edge (less the stage's margin), which the stage would show as the end of the picture.
 */
const beside = (column: Rect): Rect => ({
  x: Math.min(column.x + column.width + 100, DESKTOP.width - 140) - 720,
  y: column.y,
  width: 720,
  height: COLUMN_TOP,
})

export default function BoardLong() {
  const frame = useFrame()
  const [world] = useState(openingWorld)
  const app = useFrameHandle('app')
  const safe = useSafeArea()
  const above = { ...safe, height: safe.height - CAMERA_ROOM.long }
  const columns = around([app.rectInFrame(targets.backlog), app.rectInFrame(targets.inProgress)])
  const search = app.rectInFrame(targets.search)
  const inProgress = app.rectInFrame(targets.inProgress)
  const searched = around([search, columns])
  const camera = useCamera('app', [
    { at: 0, to: 'wide' },
    // The dialog is small on the wide shot: this is the beat's close-up.
    { at: TO_DIALOG, to: targets.dialog, area: above, maxScale: DIALOG_SCALE },
    { at: TO_BOARD, to: 'wide' },
    { at: TO_COLUMN, to: inProgress ? beside(inProgress) : targets.inProgress, area: above, maxScale: 2.4 },
    { at: TO_CARD, to: targets.rich, area: above },
    { at: TO_SEARCH, to: searched ? topOf(searched, COLUMN_TOP + 60) : 'wide' },
  ])
  // Turned at first; flat before the camera points at the dialog.
  const tilt = interpolate(frame, [0, TO_DIALOG - 2], [1, 0], motion.glide)

  const ticketClosed = useRef(false)
  useTimeline([
    { at: OPEN - APP_LAG, run: () => app.press('c') },
    { at: TO_DIALOG, run: () => playSound('whoosh') },
    ...Array.from({ length: TYPE_FRAMES }, (_, i) => ({
      at: TYPE_FROM + i - APP_LAG,
      run: () => app.type(targets.title, NEW_TITLE, i + 1),
    })),
    { at: CREATE - APP_LAG, run: () => app.press('Enter', { meta: true }) },
    { at: CREATE + 2, run: () => playSound('pop', { gain: 0.6 }) },
    ...Array.from({ length: TO_BOARD - CLOSE_TICKET }, (_, i) => ({
      at: CLOSE_TICKET + i,
      run: () => {
        if (ticketClosed.current || !app.rectInFrame(TICKET_DIALOG)) return
        ticketClosed.current = true
        app.press('Escape')
      },
    })),
    { at: TO_BOARD, run: () => playSound('whoosh') },
    { at: TO_COLUMN, run: () => playSound('whoosh') },
    { at: MOVE - APP_LAG, run: () => app.update(toInProgress(NEW_NUMBER)) },
    { at: MOVE, run: () => playSound('slide-metal') },
    { at: TO_CARD, run: () => playSound('whoosh') },
    { at: SLASH - APP_LAG, run: () => app.press('/') },
    { at: TO_SEARCH, run: () => playSound('whoosh') },
    ...Array.from(SEARCH, (_, i) => ({
      at: SEARCHING + 2 * i - APP_LAG,
      run: () => app.type(targets.search, SEARCH, i + 1),
    })),
  ])

  const newCard = app.rect(targets.newCard)
  const landing = app.rect({ ticket: NUMBERS.pastedTables })
  // Where the card goes: under the one that is in In Progress already.
  const drop = landing && { ...landing, y: landing.y + landing.height + 8 * camera.scale }
  return (
    <SceneShell
      scrim="bottom"
      caption={
        <>
          <Caption index={0} until={TO_BOARD + beats(2)} />
          <Caption index={1} from={SECOND_CAPTION} />
        </>
      }
    >
      <AppFrame
        id="app"
        {...DESKTOP}
        world={world}
        handlers={handlers}
        route={`/b/${BOARD}`}
        actor={PERSON}
        camera={camera}
        tilt={{ x: 6 * tilt, y: -12 * tilt }}
      />
      <Chips
        items={['C']}
        center={{ x: safe.x + (safe.width - 672 * DIALOG_SCALE) / 4, y: above.y + above.height / 2 }}
        from={OPEN - 3}
        until={TO_BOARD}
      />
      {newCard && drop && (
        <Cursor
          path={[
            { at: PICK, to: newCard, click: true },
            { at: MOVE, to: drop },
          ]}
          until={MOVE + beats(1)}
        />
      )}
      {CALLOUTS.map(({ target, text, side, from }) => {
        const found = app.rect(target)
        // The epic's chip has its icon before its name.
        const rect =
          found && target === targets.epic
            ? { ...found, x: found.x - 12 * camera.scale, width: found.width + 12 * camera.scale }
            : found
        return rect && <Callout key={text} text={text} rect={rect} side={side} from={from} until={from + READ} />
      })}
      <Chips items={['/']} center={{ x: safe.x + safe.width / 2, y: safe.y + 64 }} from={SLASH - 3} />
    </SceneShell>
  )
}
