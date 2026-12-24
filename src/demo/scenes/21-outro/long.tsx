import { playSound } from '../../audio/cues'
import { around } from '../../frame/camera'
import { useSafeArea } from '../../frame/use-camera'
import { Caption, Flash, Logo, SceneShell, TitleCard } from '../../kit'
import { useAt, useSceneCaptions } from '../../stage/clock'
import { beats } from '../../stage/motion'
import { motion } from '../../stage/tokens'
import { SITE } from '../../config'
import { Crop, MergeCrop } from './Crop'
import { Shift } from './Shift'
import { COLUMN_TOP, MUSIC_CREDIT, planWorld, targets, topOf } from './shared'

/*
 * The long cut, 10 seconds: three title cards slam in at 0, 1.5 and 3 s, each over a crop of the app (the plan in its
 * lane, a card running, a card merged); at 4.5 s a flash and the end card: the logo, "Plan. Ship. Merge.", "Open
 * source. MIT.", the address and the music's credit. Everything has landed by 6.5 s, so the last 3 seconds are still.
 */

// 1. 0–4.5 s: a title card on every 1.5 s, and the camera's punch-in lands on the next beat but one.
const CARDS = [0, beats(3), beats(6)]
const PUNCH_INS = CARDS.map((at) => at + beats(2))
/** How close the camera is as a card lands, so that its punch-in two beats later is a zoom you see. */
const WIDE = 1.8
/** The tour's pull request is merged on the beat after the third card lands. */
const MERGE = beats(7)
// 2. 4.5–10 s: the flash and the logo on the beat, then a line on each of the next three beats (each lands on its
// beat), the credit quietly with the second. All of it has landed by 7 s.
const FLASH = beats(9)
const LINES = [beats(10), beats(11), beats(12)].map((at) => at - motion.land)

export default function OutroLong() {
  const safe = useSafeArea()
  const captions = useSceneCaptions()
  useAt(PUNCH_INS[0] - motion.punchIn.frames, () => playSound('whoosh'))
  useAt(PUNCH_INS[1] - motion.punchIn.frames, () => playSound('whoosh'))
  useAt(PUNCH_INS[2] - motion.punchIn.frames, () => playSound('whoosh'))
  useAt(MERGE, () => playSound('success'))

  return (
    <SceneShell>
      {/* The plan in its lane, and then the card of the plan. */}
      <Crop
        id="plan"
        world={planWorld}
        from={0}
        until={CARDS[1]}
        shots={() => [
          { at: 0, to: targets.lane, area: safe },
          { at: PUNCH_INS[0] - motion.punchIn.frames, to: targets.planCard, area: safe },
        ]}
      />
      {/* The top of In Progress, and then the card that is running. */}
      <Crop
        id="running"
        center={targets.inProgress}
        from={CARDS[1]}
        until={CARDS[2]}
        shots={(app) => {
          const column = app.rectInFrame(targets.inProgress)
          return [
            { at: 0, to: column ? topOf(column, COLUMN_TOP) : targets.inProgress, area: safe, maxScale: WIDE },
            { at: PUNCH_INS[1] - motion.punchIn.frames, to: targets.runLine, area: safe },
          ]
        }}
      />
      {/* Review and Done: the card is merged and arrives at the top of Done. */}
      <MergeCrop
        id="merged"
        from={CARDS[2]}
        until={FLASH}
        mergeAt={MERGE}
        shots={(app) => {
          const columns = around([app.rectInFrame(targets.review), app.rectInFrame(targets.done)])
          return [
            { at: 0, to: columns ? topOf(columns, COLUMN_TOP) : targets.done, area: safe, maxScale: WIDE },
            { at: PUNCH_INS[2] - motion.punchIn.frames, to: targets.merging, area: safe },
          ]
        }}
      />
      <TitleCard text={captions[0]} at={CARDS[0]} until={CARDS[1]} />
      <TitleCard text={captions[1]} at={CARDS[1]} until={CARDS[2]} />
      <TitleCard text={captions[2]} at={CARDS[2]} until={FLASH} />

      <Flash at={FLASH} />
      <Logo at={FLASH} size={112} center={{ x: 960, y: 300 }} />
      <Shift y={440}>
        <Caption index={3} position="top" size={72} from={LINES[0]} />
      </Shift>
      <Shift y={560}>
        <Caption index={4} position="top" size={48} from={LINES[1]} />
      </Shift>
      <Shift y={660}>
        <Caption text={`*${SITE}*`} position="top" size={72} from={LINES[2]} sound={false} />
      </Shift>
      {MUSIC_CREDIT && <Caption text={MUSIC_CREDIT} position="bottom" size={48} from={LINES[1]} sound={false} />}
    </SceneShell>
  )
}
