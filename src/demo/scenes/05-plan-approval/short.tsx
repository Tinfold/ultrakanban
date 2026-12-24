import { useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import type { Rect } from '../../frame/camera'
import { PHONE } from '../../frame/sizes'
import { useCamera, useSafeArea } from '../../frame/use-camera'
import { APP_LAG, useFrameHandle } from '../../frame/use-frame-handle'
import { Caption, Cursor, SceneShell, Stamp } from '../../kit'
import { useTimeline } from '../../stage/clock'
import { beats } from '../../stage/motion'
import { motion } from '../../stage/tokens'
import { PERSON } from '../../story/ids'
import { CAMERA_ROOM, handlers, openingWorld, TICKET_ROUTE, targets } from './shared'

/*
 * The short cut, 2 seconds: the ticket's approval panel on a phone, close, as the ticket opens. The cursor arrives and
 * presses Approve on the beat at 1 s, and the camera pulls back to the whole phone as the stamp lands on the next beat:
 * the panel is gone, and the app's toast says the agent carries on.
 */

const APPROVE = beats(2)
const STAMP = beats(3)
const PULL_BACK = STAMP - motion.pullBack.frames

/**
 * The ticket's dialog is first drawn on frame 8 and its opening ends on frame 12: the app opens it at the link, but its
 * transition waits for animation frames, which the film runs once a frame. On a phone the panel is at the bottom of the
 * dialog, half under the frame's edge, so the dialog is scrolled down by `SCROLL` px on the frame it comes.
 *
 * The camera stands still while the dialog fades in: drawn through the blur of a camera move, its first frame came out
 * a few pixels different from one render to the next. Hence the close-up from the start, and the zoom with the stamp.
 */
const DIALOG = 8
/**
 * By a number, not to the Approve button: the dialog is still zooming in on frame 8, and a scroll worked out from where
 * the button stands then comes out a fraction of a pixel different from one render to the next.
 */
const SCROLL = 230
/**
 * The panel's heading, its Approve button and the model it runs with, in the phone frame's px, once the dialog is
 * scrolled: the button stands at 296–397 × 395–423 then. A rectangle, not a target, because the first shot is before
 * the dialog is there to be measured.
 */
const PANEL_ROW: Rect = { x: 16, y: 365, width: PHONE.width - 32, height: 130 }

export default function PlanApprovalShort() {
  const [world] = useState(openingWorld)
  const app = useFrameHandle('app')
  const safe = useSafeArea()
  const above = { ...safe, height: safe.height - CAMERA_ROOM.short }
  const [buttonAt, setButtonAt] = useState<Rect | null>(null)
  const camera = useCamera('app', [
    { at: 0, to: PANEL_ROW, area: above },
    { at: PULL_BACK, to: 'wide' },
  ])

  useTimeline([
    { at: PULL_BACK, run: () => playSound('whoosh') },
    { at: DIALOG, run: () => app.scrollTo(SCROLL) },
    { at: APPROVE - beats(1), run: () => setButtonAt(app.rect(targets.approve)) },
    { at: APPROVE - APP_LAG, run: () => app.click(targets.approve) },
  ])

  return (
    <SceneShell scrim="bottom" caption={<Caption index={0} />}>
      <AppFrame
        id="app"
        {...PHONE}
        world={world}
        handlers={handlers}
        route={TICKET_ROUTE}
        actor={PERSON}
        camera={camera}
      />
      {buttonAt && <Cursor path={[{ at: APPROVE, to: buttonAt, click: true }]} until={STAMP} />}
      <Stamp text="Approved" at={STAMP} />
    </SceneShell>
  )
}
