import { useState } from 'react'
import { playSound } from '../../audio/cues'
import type { Rect } from '../../frame/camera'
import { DESKTOP } from '../../frame/sizes'
import { useCamera, useSafeArea } from '../../frame/use-camera'
import { APP_LAG } from '../../frame/use-frame-handle'
import { Caption, Cursor } from '../../kit'
import { useFrame, useTimeline } from '../../stage/clock'
import { bars, beats } from '../../stage/motion'
import { motion } from '../../stage/tokens'
import { BOARD, PERSON } from '../../story/ids'
import { CAMERA_ROOM, DARK, menuShot, moveOn, openingWorld, splitAt, targets, useBothFrames } from './shared'
import { ThemeSplit } from './ThemeSplit'

/*
 * The long cut, 8 seconds: the board dark, then a diagonal line sweeps in and half of it is light; a card moves in
 * both halves; the line sweeps on and all is light. The cursor opens the header's theme menu and picks Dark: the line
 * sweeps back and the dark comes back from the lower left, the menu last. No tilt: the line is the picture's diagonal.
 */

// 1. 0–2 s: dark and wide; on the beat at 1 s the line sweeps in to the middle.
const HALF = beats(2)
// 2. 2–4 s: the split holds; the card moves on, across the line, on the bar line at 2 s; on the beat at 3 s the line sweeps on.
const MOVE = bars(1)
const ALL_LIGHT = beats(6)
// 3. 4–6 s: the punch-in on the header's right end lands at 4 s; the cursor opens the menu at 4.5 s, then rests on Dark.
const MENU = beats(8)
const PUNCH_IN = MENU - motion.punchIn.frames
const OPEN = beats(9)
const ON_DARK = beats(11)
// 4. 6–8 s: the click on Dark on the bar line at 6 s, the sweep back; the menu closes, and the pull-back lands at 7.5 s.
const PICK = bars(3)
const BACK = 12
const CAPTIONS_OUT = beats(14)
const PULLED_BACK = beats(15)
const PULL_BACK = PULLED_BACK - motion.pullBack.frames

const SWEEPS = [
  { at: HALF, to: 0.5, frames: 14 },
  { at: ALL_LIGHT, to: 1, frames: 14 },
  { at: PICK, to: 0, frames: BACK },
]

export default function ThemesLong() {
  const frame = useFrame()
  const [world] = useState(openingWorld)
  const app = useBothFrames()
  const safe = useSafeArea()
  // The header's right end goes to the upper right of the stage, so that the menu is the last thing the dark reaches.
  const upperRight: Rect = {
    x: safe.x + safe.width * 0.4,
    y: safe.y,
    width: safe.width * 0.6,
    height: safe.height - CAMERA_ROOM.long,
  }
  const theme = app.rectInFrame(targets.theme)
  const camera = useCamera(DARK, [
    { at: 0, to: 'wide' },
    { at: PUNCH_IN, to: theme ? menuShot(theme, DESKTOP.width) : targets.theme, area: upperRight },
    { at: PULL_BACK, to: 'wide' },
  ])
  // Where the cursor goes, as the camera has them once it has landed and the menu is open.
  const [themeAt, setThemeAt] = useState<Rect | null>(null)
  const [darkAt, setDarkAt] = useState<Rect | null>(null)

  useTimeline([
    { at: HALF, run: () => playSound('whoosh') },
    { at: MOVE - APP_LAG, run: () => app.update(moveOn) },
    { at: MOVE, run: () => playSound('slide-metal') },
    { at: ALL_LIGHT, run: () => playSound('whoosh', { gain: 0.6 }) },
    { at: PUNCH_IN, run: () => playSound('whoosh') },
    { at: MENU, run: () => setThemeAt(app.rect(targets.theme)) },
    { at: OPEN - APP_LAG, run: () => app.click(targets.theme) },
    { at: OPEN, run: () => playSound('click') },
    { at: OPEN + motion.settle, run: () => setDarkAt(app.rect(targets.dark)) },
    { at: ON_DARK - APP_LAG, run: () => app.hover(targets.dark) },
    // The sweep is the film's: the light frame turns dark for real on its last frame, when none of it shows.
    { at: PICK, run: () => playSound('switch') },
    { at: PICK + BACK, run: () => app.click(targets.dark) },
    { at: PULL_BACK, run: () => playSound('whoosh') },
  ])

  return (
    <ThemeSplit
      split={splitAt(frame, 0, SWEEPS)}
      size={DESKTOP}
      world={world}
      route={`/b/${BOARD}`}
      actor={PERSON}
      camera={camera}
      scrim="bottom"
      scrimUntil={PULLED_BACK}
      caption={(sound) => (
        <>
          <Caption index={0} until={ALL_LIGHT + beats(1)} sound={sound ? undefined : false} />
          <Caption index={1} from={MENU} until={CAPTIONS_OUT} sound={sound ? undefined : false} />
        </>
      )}
    >
      {themeAt && (
        <Cursor
          sound={false}
          path={[
            { at: OPEN, to: themeAt, click: true },
            ...(darkAt
              ? [
                  { at: ON_DARK, to: darkAt },
                  { at: PICK, to: darkAt, click: true },
                ]
              : []),
          ]}
          until={PULL_BACK}
        />
      )}
    </ThemeSplit>
  )
}
