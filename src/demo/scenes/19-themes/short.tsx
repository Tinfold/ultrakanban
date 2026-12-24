import { useState } from 'react'
import { playSound } from '../../audio/cues'
import type { Rect } from '../../frame/camera'
import { PHONE } from '../../frame/sizes'
import { useCamera, useSafeArea } from '../../frame/use-camera'
import { APP_LAG } from '../../frame/use-frame-handle'
import { Caption, Cursor } from '../../kit'
import { useFrame, useTimeline } from '../../stage/clock'
import { beats } from '../../stage/motion'
import { motion, space } from '../../stage/tokens'
import { BOARD, PERSON } from '../../story/ids'
import { CAMERA_ROOM, DARK, menuShot, openingWorld, splitAt, targets, useBothFrames } from './shared'
import { ThemeSplit } from './ThemeSplit'

/*
 * The short cut, 2 seconds: one moment, framed for a phone. The phone-size board, close on its top, already split down
 * the diagonal. The camera goes in on the theme button as the cursor clicks it at 0.5 s; the menu opens in the light
 * half, the cursor picks Dark at 1 s and the dark sweeps over it all. From 1.33 s it is dark, the camera pushing.
 */

const OPEN = beats(1)
const PUNCH_IN = OPEN - motion.punchIn.frames
const PICK = beats(2)
const BACK = 10

const SWEEPS = [{ at: PICK, to: 0, frames: BACK }]

/*
 * Sounds: 3 caption, 15 click, 30 switch. The punch-in at 5 is silent: 17's last chip pops 12 frames before the cut,
 * and with a whoosh there would be four cues within 30 frames across it.
 */

export default function ThemesShort() {
  const frame = useFrame()
  const [world] = useState(openingWorld)
  const app = useBothFrames()
  const safe = useSafeArea()
  const above: Rect = { ...safe, height: safe.height - CAMERA_ROOM.short }
  // The menu on the upper right of the stage: the light half.
  const upperRight: Rect = {
    ...above,
    x: safe.x + safe.width * 0.25,
    width: safe.width * 0.75,
    height: above.height / 2,
  }
  const theme = app.rectInFrame(targets.theme)
  const camera = useCamera(DARK, [
    // The top of the board: the header and the first cards.
    { at: 0, to: theme ? topOfBoard(theme) : targets.theme, area: above },
    { at: PUNCH_IN, to: theme ? menuShot(theme, PHONE.width, space(28)) : targets.theme, area: upperRight },
  ])
  // Where the cursor goes, as the camera has them: the button while it goes in, Dark once the menu is open.
  const themeAt = app.rect(targets.theme)
  const [darkAt, setDarkAt] = useState<Rect | null>(null)

  useTimeline([
    { at: OPEN - APP_LAG, run: () => app.click(targets.theme) },
    { at: OPEN, run: () => playSound('click') },
    { at: OPEN + 5, run: () => setDarkAt(app.rect(targets.dark)) },
    { at: OPEN + 6, run: () => app.hover(targets.dark) },
    { at: PICK, run: () => playSound('switch') },
    { at: PICK + BACK, run: () => app.click(targets.dark) },
  ])

  return (
    <ThemeSplit
      split={splitAt(frame, 0.5, SWEEPS)}
      size={PHONE}
      world={world}
      route={`/b/${BOARD}`}
      actor={PERSON}
      camera={camera}
      scrim="bottom"
      caption={(sound) => <Caption index={0} sound={sound ? undefined : false} />}
    >
      {themeAt && (
        <Cursor
          sound={false}
          path={[
            { at: 0, to: { x: themeAt.x - space(20), y: themeAt.y + space(40) } },
            { at: OPEN, to: themeAt, click: true },
            ...(darkAt ? [{ at: PICK, to: darkAt, click: true }] : []),
          ]}
          until={PICK + BACK + motion.settle}
        />
      )}
    </ThemeSplit>
  )
}

/** The header and the top of the board under it, in the frame's px: as tall again as the phone is wide. */
const topOfBoard = (theme: Rect): Rect => ({ x: 0, y: 0, width: PHONE.width, height: theme.y + PHONE.width })
