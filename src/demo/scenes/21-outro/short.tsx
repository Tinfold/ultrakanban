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
 * The short cut, 6 seconds: the three words of the caption slam in one a second, each over a close crop of the desktop
 * board (the plan's lane, a card running, a card merged); at 3 s a flash and the end card: the logo, the address,
 * "Open source · MIT" and the music's credit. Everything has landed by 4.5 s, so the last 1.5 seconds are still.
 */

// 0–3 s: a word on every second, and the camera's punch-in lands on the beat after it.
const WORDS = [0, beats(2), beats(4)]
const PUNCH_INS = WORDS.map((at) => at + beats(1))
/** The tour's pull request is merged as the third punch-in lands on the top of Done. */
const MERGE = PUNCH_INS[2]
// 3–6 s: the flash and the logo on the beat, with the music's credit quietly at the bottom (it needs the 3 s to be
// read); the address on the next beat, then the line under it.
const FLASH = beats(6)
const ADDRESS = beats(7)
const LICENCE = beats(7) + motion.land + 2 * motion.stagger

/** How close the camera is as a word lands, so that its punch-in on the next beat is a zoom you see. */
const WIDE = 1.6

/** Not in the storyboard: the end card's line under the address, as the ticket of the scene words it. */
const OPEN_SOURCE = 'Open source · MIT'

/** The credit takes two lines on a phone: the artist's name is kept on one, after "by". */
const CREDIT = MUSIC_CREDIT?.replace(/ by (.+?) \(/, (_, artist: string) => ` by ${artist.replaceAll(' ', '\u00a0')} (`)

export default function OutroShort() {
  const safe = useSafeArea()
  const words = useSceneCaptions()[0].split(' ')
  useAt(PUNCH_INS[0] - motion.punchIn.frames, () => playSound('whoosh'))
  useAt(PUNCH_INS[1] - motion.punchIn.frames, () => playSound('whoosh'))
  useAt(PUNCH_INS[2] - motion.punchIn.frames, () => playSound('whoosh'))
  useAt(MERGE, () => playSound('success'))

  return (
    <SceneShell>
      <Crop
        id="plan"
        world={planWorld}
        from={0}
        until={WORDS[1]}
        shots={() => [
          { at: 0, to: targets.lane, area: safe, maxScale: WIDE },
          { at: PUNCH_INS[0] - motion.punchIn.frames, to: targets.planCard, area: safe },
        ]}
      />
      <Crop
        id="running"
        center={targets.inProgress}
        from={WORDS[1]}
        until={WORDS[2]}
        shots={(app) => {
          const column = app.rectInFrame(targets.inProgress)
          return [
            { at: 0, to: column ? topOf(column, COLUMN_TOP) : targets.inProgress, area: safe, maxScale: WIDE },
            { at: PUNCH_INS[1] - motion.punchIn.frames, to: targets.runLine, area: safe },
          ]
        }}
      />
      {/* Review and Done, then close on the top of Done as the card arrives there. */}
      <MergeCrop
        id="merged"
        from={WORDS[2]}
        until={FLASH}
        mergeAt={MERGE}
        shots={(app) => {
          const review = app.rectInFrame(targets.review)
          const done = app.rectInFrame(targets.done)
          const columns = around([review, done])
          return [
            { at: 0, to: columns ? topOf(columns, COLUMN_TOP) : targets.done, area: safe, maxScale: WIDE },
            {
              at: PUNCH_INS[2] - motion.punchIn.frames,
              to: done ? topOf(done, COLUMN_TOP / 2) : targets.done,
              area: safe,
            },
          ]
        }}
      />
      {words.map((word, i) => (
        <TitleCard key={word} text={word} at={WORDS[i]} until={WORDS[i + 1] ?? FLASH} size={160} />
      ))}

      <Flash at={FLASH} />
      <Logo at={FLASH} center={{ x: 540, y: 640 }} />
      <Shift y={680}>
        <Caption text={`*${SITE}*`} position="top" size={72} from={ADDRESS - motion.land} />
      </Shift>
      <Shift y={800}>
        <Caption text={OPEN_SOURCE} position="top" size={48} from={LICENCE - motion.land} sound={false} />
      </Shift>
      {CREDIT && <Caption text={CREDIT} position="bottom" size={48} from={FLASH} sound={false} />}
    </SceneShell>
  )
}
