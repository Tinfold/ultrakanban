import { useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import { around, project, type Rect } from '../../frame/camera'
import { DESKTOP } from '../../frame/sizes'
import { useCamera, useSafeArea } from '../../frame/use-camera'
import { APP_LAG, useFrameHandle } from '../../frame/use-frame-handle'
import { Callout, Caption, Chips, Cursor, SceneShell } from '../../kit'
import { useFrame, useTimeline } from '../../stage/clock'
import { beats, easeInOutCubic, interpolate } from '../../stage/motion'
import { motion } from '../../stage/tokens'
import { BOARD, PERSON } from '../../story/ids'
import {
  CAMERA_ROOM,
  COMMENT,
  CONFIRM,
  DIALOG,
  ended,
  handlers,
  openingWorld,
  reading,
  reply,
  STEERED,
  targets,
  THREAD,
  topOf,
  openingEntries,
  useOpenDialog,
} from './shared'

/*
 * The long cut, 10 seconds. 0–5 s: #69's dialog, open on its activity; the comment is typed into the app's own box and
 * posted with ⌘↵, the run's step turns to "Reading your comment" and the agent answers. 5–10 s: the board, where the
 * cursor presses the card's Stop button and confirms; the run line turns amber, then the run ends and the card keeps
 * its agent. The dialog is open, on its activity, from the first frame (`useOpenDialog`).
 */

// 1. 0–5 s
const TO_TYPING = beats(2) - motion.punchIn.frames
const TYPE_FROM = beats(2)
const TYPE_FRAMES = 24
const POST = beats(4)
const READING = beats(5)
const REPLY = beats(8)
/** The camera follows the thread: the comment and the run's line (landing as the step changes), then the reply too, once the dialog has scrolled to it. */
const TO_READING = READING - motion.glide.frames
const TO_REPLY = REPLY + 1
const CLOSE = beats(9) + 5
// 2. 5–10 s
const TO_BOARD = beats(10) - motion.pullBack.frames
const PRESS_STOP = beats(11)
const TO_STOP = PRESS_STOP - motion.punchIn.frames
const CONFIRM_AT = beats(12)
const TO_CARD = beats(13) - motion.punchIn.frames
const ENDED = beats(15)
const TO_COLUMN = beats(18) - motion.pullBack.frames

/** The callouts' sizes, in frames. */
const CALLOUT_ONE = { from: POST - 4, until: CLOSE + 4 }
const CALLOUT_TWO = { from: beats(11) + 9, until: beats(20) - 4 }

/** The part of the frame that the second shot of the board fits: the card, the Stop button and the confirmation. */
const stopShot = (card: Rect | null): Rect | null => card && around([card, DIALOG])

/** The first and third shots' rectangles, in the app's px: see `THREAD`. */
const { typing, comment, thread } = THREAD

/** How far the dialog scrolls to show the end of its activity, in the app's px. */
const DIALOG_END = 292

/** The dialog's scroll, in the app's px: with each entry the activity gets 98 px longer, and the dialog follows. */
const SCROLLS = [
  { from: POST + 2, frames: 10, at: DIALOG_END, to: DIALOG_END + 98 },
  { from: REPLY, frames: 10, at: DIALOG_END + 98, to: DIALOG_END + 196 },
]

export default function SteerLong() {
  const frame = useFrame()
  const [world] = useState(() => openingWorld())
  const app = useFrameHandle('app')
  useOpenDialog(app, openingEntries(), DIALOG_END)
  const safe = useSafeArea()
  const above = { ...safe, height: safe.height - CAMERA_ROOM.long }
  const card = app.rectInFrame(targets.card)
  const inProgress = app.rectInFrame(targets.inProgress)
  // The second half leaves room above for the callout.
  const lowered = { ...above, y: above.y + 104, height: above.height - 104 }
  const camera = useCamera('app', [
    { at: 0, to: 'wide' },
    { at: TO_TYPING, to: typing, area: above },
    { at: TO_READING, to: comment, area: above },
    { at: TO_REPLY, to: thread, area: above },
    { at: TO_BOARD, to: 'wide' },
    { at: TO_STOP, to: stopShot(card) ?? targets.card, area: lowered },
    { at: TO_CARD, to: card ?? targets.card, area: lowered, maxScale: 2.6 },
    { at: TO_COLUMN, to: inProgress ? topOf(inProgress, 300) : targets.inProgress, area: lowered },
  ])
  // Turned at first, flat before the camera points at anything.
  const tilt = interpolate(frame, [0, beats(1)], [1, 0], motion.glide)

  useTimeline([
    // The dialog's scroll: down to the box, then with each new entry so that the box stays where it was.
    ...SCROLLS.flatMap(({ from, frames, to, at }) =>
      Array.from({ length: frames }, (_, i) => ({
        at: from + i,
        run: () => app.scrollTo(Math.round(at + (to - at) * easeInOutCubic((i + 1) / frames))),
      })),
    ),
    { at: TO_TYPING, run: () => playSound('whoosh') },
    ...Array.from({ length: TYPE_FRAMES }, (_, i) => ({
      at: TYPE_FROM + i - APP_LAG,
      run: () => app.type(targets.composer, COMMENT, Math.ceil(((i + 1) * COMMENT.length) / TYPE_FRAMES)),
    })),
    { at: POST - APP_LAG, run: () => app.press('Enter', { meta: true }) },
    { at: TO_READING, run: () => playSound('whoosh', { gain: 0.6 }) },
    // Not `APP_LAG` early: the camera's glide lands on this beat, and an update made on its last but one frame shows
    // differently on it from one render to the next. The step turns on the frame after the beat.
    { at: READING, run: () => app.update(reading()) },
    { at: TO_REPLY, run: () => playSound('whoosh', { gain: 0.6 }) },
    { at: REPLY - APP_LAG, run: () => app.update(reply()) },
    { at: REPLY, run: () => playSound('pop', { gain: 0.6 }) },
    { at: CLOSE - APP_LAG, run: () => app.press('Escape') },
    { at: TO_BOARD, run: () => playSound('whoosh') },
    { at: TO_STOP, run: () => playSound('whoosh') },
    { at: PRESS_STOP - APP_LAG, run: () => app.click(targets.stop) },
    { at: CONFIRM_AT - APP_LAG, run: () => app.click(targets.confirm) },
    { at: TO_CARD, run: () => playSound('whoosh', { gain: 0.6 }) },
    { at: ENDED, run: () => app.update(ended()) },
    { at: TO_COLUMN, run: () => playSound('whoosh', { gain: 0.6 }) },
  ])

  const composer = app.rect(targets.composer)
  const stop = app.rect(targets.stop)
  const cardRect = app.rect(targets.card)
  return (
    <SceneShell
      scrim="bottom"
      caption={
        <>
          <Caption index={0} until={CLOSE} />
          <Caption index={1} from={beats(10)} sound={false} />
        </>
      }
    >
      <AppFrame
        id="app"
        {...DESKTOP}
        world={world}
        handlers={handlers}
        route={`/b/${BOARD}?ticket=${STEERED.id}`}
        actor={PERSON}
        camera={camera}
        tilt={{ x: 6 * tilt, y: -12 * tilt }}
      />
      {composer && (
        <Chips
          items={['⌘ ↵']}
          center={{ x: composer.x + composer.width - 160, y: composer.y + composer.height * 0.4 }}
          from={POST - beats(1)}
          until={POST + 4}
        />
      )}
      {composer && (
        <Callout
          text="the agent wakes up at once"
          rect={app.rect(targets.liveRun) ?? composer}
          side="bottom"
          from={CALLOUT_ONE.from}
          until={CALLOUT_ONE.until}
        />
      )}
      {stop && (
        <Cursor
          path={[
            { at: PRESS_STOP, to: stop, click: true },
            { at: CONFIRM_AT, to: project(camera, CONFIRM), click: true },
          ]}
          until={CONFIRM_AT + beats(1)}
        />
      )}
      {cardRect && (
        <Callout
          text="it keeps its work and carries on with your new instructions"
          rect={cardRect}
          side="top"
          sound={false}
          from={CALLOUT_TWO.from}
          until={CALLOUT_TWO.until}
        />
      )}
    </SceneShell>
  )
}
