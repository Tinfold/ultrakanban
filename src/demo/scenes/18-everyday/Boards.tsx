import { useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import { DESKTOP } from '../../frame/sizes'
import { useCamera } from '../../frame/use-camera'
import { APP_LAG, useFrameHandle } from '../../frame/use-frame-handle'
import { Cursor } from '../../kit'
import { useFrame, useTimeline } from '../../stage/clock'
import { interpolate } from '../../stage/motion'
import { motion } from '../../stage/tokens'
import { BOARD, PERSON } from '../../story/ids'
import { BeatChip } from './BeatChip'
import { handlers, inBeat, STARTS, targets, workingWorld, useRoom } from './shared'

/*
 * Beat 4, 6–8 s: many boards. The board switcher opens with three boards on the beat at 6.5 s; on the beat at 7 s the
 * new board dialog opens, with its templates.
 */

const START = STARTS.boards
const SWITCHER = START + 15
const NEW_BOARD = START + 30
/** The new board dialog in the app's px: it is centred in the window. */
const DIALOG = { x: 416, y: 216, width: 448, height: 288 }
/** Where the menu's New board item is from the switcher button's top left, in the app's px. */
const ITEM_FROM_SWITCHER = { x: 192, y: 261 }

export function Boards() {
  const frame = useFrame()
  const [world] = useState(workingWorld)
  const app = useFrameHandle('boards')
  const room = useRoom()
  const switcher = app.rectInFrame(targets.switcher)
  const camera = useCamera('boards', [
    { at: 0, to: 'wide' },
    {
      at: SWITCHER - motion.punchIn.frames,
      to: switcher ? { x: switcher.x - 16, y: switcher.y - 8, width: 420, height: 340 } : targets.switcher,
      area: room,
      maxScale: 2.4,
    },
    // On the click, to the dialog and its templates, landing on the beat after.
    { at: NEW_BOARD, to: DIALOG, area: room, frames: 15 },
  ])
  const tilt = interpolate(frame, [START, SWITCHER], [1, 0], motion.glide)

  useTimeline([
    { at: SWITCHER - motion.punchIn.frames, run: () => playSound('whoosh') },
    { at: SWITCHER - APP_LAG, run: () => app.click(targets.switcher) },
    { at: NEW_BOARD - APP_LAG, run: () => app.click(targets.newBoard) },
    { at: START, run: () => playSound('hit') },
  ])

  const active = inBeat(frame, START)
  const button = app.rect(targets.switcher)
  return (
    <>
      <div style={{ position: 'absolute', inset: 0, opacity: active ? 1 : 0 }}>
        <AppFrame
          id="boards"
          {...DESKTOP}
          world={world}
          handlers={handlers}
          route={`/b/${BOARD}`}
          actor={PERSON}
          camera={camera}
          tilt={{ x: 6 * tilt, y: -12 * tilt }}
        />
      </div>
      {active && (
        <>
          <BeatChip text="Many boards" at={START} until={NEW_BOARD} sound={false} />
          <BeatChip text="Templates, export, import" at={NEW_BOARD - 6} sound={false} />
          {button && (
            <Cursor
              path={[
                { at: SWITCHER, to: button, click: true },
                {
                  at: NEW_BOARD,
                  to: {
                    x: button.x + ITEM_FROM_SWITCHER.x * camera.scale,
                    y: button.y + ITEM_FROM_SWITCHER.y * camera.scale,
                  },
                  click: true,
                },
              ]}
            />
          )}
        </>
      )}
    </>
  )
}
