import { useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import { around, type Rect } from '../../frame/camera'
import { DESKTOP } from '../../frame/sizes'
import { useCamera, useSafeArea } from '../../frame/use-camera'
import { APP_LAG, useFrameHandle } from '../../frame/use-frame-handle'
import { Caption, Chips, SceneShell, Terminal } from '../../kit'
import { useTimeline } from '../../stage/clock'
import { beats } from '../../stage/motion'
import { motion } from '../../stage/tokens'
import { BOARD, PERSON } from '../../story/ids'
import { AGENT, answer, claimed, COLUMN_TOP, COMMAND, openingWorld, targets, topOf } from './shared'

/*
 * The short cut, 4 seconds: one moment, framed for a phone. The board above, close on Todo and In Progress, and a
 * terminal under it: the command is nearly all there from the first frame (it is done at 1.5 s) and the answer comes
 * on the beat at 2 s, as the card gets its agent and moves. From there the agents it works with pop in, one a beat, and
 * the camera comes closer onto the card at 3.5 s. The command and the answer fill the terminal, which scrolls: the
 * command's first lines have gone by when the answer is there.
 */

/** The command is typed a character a frame: it starts before the scene's first frame, so that it is done at 1.5 s. */
const TYPED = beats(3) - COMMAND.length
const ANSWER = beats(4)
const COLUMNS_IN = beats(2) - motion.punchIn.frames
const CHIPS = beats(4)
/** The camera comes closer onto the card in In Progress, landing at 3.5 s, once the chips have started. */
const CARD = beats(7)
const CARD_IN = CARD - motion.punchIn.frames

export default function AnyAgentShort() {
  const [world] = useState(openingWorld)
  const [reply] = useState(() => answer(world))
  const app = useFrameHandle('app')
  const safe = useSafeArea()
  // The board takes the top of the safe area, the terminal under it and the chips under that, above the caption.
  const board: Rect = { ...safe, height: 460 }
  const terminal: Rect = { x: safe.x, y: safe.y + 480, width: safe.width, height: 300 }
  const chips = { x: safe.x + safe.width / 2, y: safe.y + 880 }
  const columns = around([app.rectInFrame(targets.todo), app.rectInFrame(targets.inProgress)])
  const camera = useCamera('app', [
    { at: 0, to: 'wide', area: board },
    // The first cards of Todo and In Progress: the card, and where it is going.
    { at: COLUMNS_IN, to: columns ? topOf(columns, COLUMN_TOP) : 'wide', area: board },
    // The card where it landed: its agent and its badge, large enough to read.
    { at: CARD_IN, to: targets.card, area: board },
  ])

  useTimeline([
    { at: COLUMNS_IN, run: () => playSound('whoosh') },
    { at: CARD_IN, run: () => playSound('whoosh') },
    { at: ANSWER - APP_LAG, run: () => app.update(claimed) },
    { at: ANSWER, run: () => playSound('slide-metal') },
  ])

  return (
    <SceneShell scrim="bottom" caption={<Caption index={0} />}>
      <AppFrame id="app" {...DESKTOP} world={world} actor={PERSON} route={`/b/${BOARD}`} camera={camera} />
      <Terminal
        rect={terminal}
        title={AGENT}
        sound={false}
        lines={[
          { at: TYPED, type: COMMAND },
          { at: ANSWER, print: reply },
        ]}
      />
      <Chips
        items={['Claude Code', 'Codex', 'Gemini CLI', 'local models']}
        from={CHIPS}
        stagger={beats(1)}
        center={chips}
      />
    </SceneShell>
  )
}
