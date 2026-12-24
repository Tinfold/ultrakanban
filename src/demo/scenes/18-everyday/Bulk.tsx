import { useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import { around } from '../../frame/camera'
import { DESKTOP } from '../../frame/sizes'
import { useCamera } from '../../frame/use-camera'
import { APP_LAG, useFrameHandle } from '../../frame/use-frame-handle'
import { Cursor } from '../../kit'
import { useFrame, useTimeline } from '../../stage/clock'
import { interpolate } from '../../stage/motion'
import { motion } from '../../stage/tokens'
import { BOARD, PERSON } from '../../story/ids'
import { BeatChip } from './BeatChip'
import { bulkWorld, handlers, inBeat, SELECTED, STARTS, targets, useRoom } from './shared'

/*
 * Beat 1, 0–2 s: bulk edits. `x` turns selecting on as the beat starts, the camera is on the bulk bar by the beat at
 * 0.5 s and its count goes from 1 to 3 as the cards are ticked; the cursor opens Move on the beat at 1 s and picks In
 * Progress on the beat at 1.5 s, where the cards land; the camera pulls back to the two columns as they do, and they
 * rest for the last half second.
 */

const START = STARTS.bulk
const PUNCH_IN = START + 15
/** The cards are ticked, the first on the beat, the others while the cursor sweeps down to the bar. */
const PICKS = [START + 15, START + 21, START + 27] as const
const MOVE = START + 30
const ITEM = START + 45
const PULL_BACK = ITEM + 1

/** The label stands over the empty column at the left of the shot, not over the cards. */
const CHIP_X = 360

/** How far the shot of the two columns reaches down from their tops, in the app's px: the cards that landed. */
const COLUMN_DEPTH = 460
/** Where the menu's In Progress item is from the middle of the Move button, in the app's px. */
const ITEM_FROM_MOVE = { x: 0, y: -115 }

export function Bulk() {
  const frame = useFrame()
  const [world] = useState(bulkWorld)
  const app = useFrameHandle('bulk')
  const room = useRoom()

  const bar = app.rectInFrame(targets.bar)
  const columns = around([app.rectInFrame(targets.todo), app.rectInFrame(targets.inProgress)])
  const camera = useCamera('bulk', [
    { at: 0, to: 'wide' },
    // The bar's left part and the menu that opens over its Move button.
    {
      at: PUNCH_IN - motion.punchIn.frames,
      to: bar ? { x: bar.x - 24, y: bar.y - 280, width: 440, height: bar.height + 304 } : targets.bar,
      area: room,
    },
    {
      at: PULL_BACK,
      to: columns ? { ...columns, height: Math.min(columns.height, COLUMN_DEPTH) } : 'wide',
      area: room,
    },
  ])
  const tilt = interpolate(frame, [START, PUNCH_IN], [1, 0], motion.glide)

  useTimeline([
    { at: START, run: () => app.press('x') },
    ...SELECTED.map((number, i) => ({ at: PICKS[i] - APP_LAG, run: () => app.click(targets.card(number)) })),
    { at: MOVE - APP_LAG, run: () => app.click(targets.move) },
    { at: ITEM - APP_LAG, run: () => app.click(targets.inProgressItem) },
    { at: PUNCH_IN - motion.punchIn.frames, run: () => playSound('whoosh') },
    // The cursor's own clicks are silent: the one on the menu's item is the cards' slide.
    { at: MOVE, run: () => playSound('click') },
    { at: ITEM, run: () => playSound('slide-metal') },
  ])

  const active = inBeat(frame, START)
  const move = app.rect(targets.move)
  return (
    <>
      <div style={{ position: 'absolute', inset: 0, opacity: active ? 1 : 0 }}>
        <AppFrame
          id="bulk"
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
          <BeatChip text="Bulk edits" at={START} until={ITEM} sound={false} x={CHIP_X} />
          {move && (
            <Cursor
              sound={false}
              path={[
                { at: MOVE, to: move, click: true },
                {
                  at: ITEM,
                  to: {
                    x: move.x + move.width / 2 + ITEM_FROM_MOVE.x * camera.scale,
                    y: move.y + move.height / 2 + ITEM_FROM_MOVE.y * camera.scale,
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
