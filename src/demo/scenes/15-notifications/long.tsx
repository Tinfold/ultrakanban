import { useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import { project, type Rect } from '../../frame/camera'
import { DESKTOP, PHONE } from '../../frame/sizes'
import { useCamera, useSafeArea } from '../../frame/use-camera'
import { useFrameHandle } from '../../frame/use-frame-handle'
import { Caption, Chips, PhoneNotification, SceneShell } from '../../kit'
import { useFrame, useTimeline } from '../../stage/clock'
import { beats, interpolate } from '../../stage/motion'
import { color, motion, radius } from '../../stage/tokens'
import { BOARD, PERSON } from '../../story/ids'
import { banners, CAMERA_ROOM, openingWorld, targets, useSettingsOpened } from './shared'

/*
 * The long cut, 8 seconds, in two frames side by side: the board's real settings on the left, on Notifications with
 * the URL field filled in, and on the right a phone-size board, set back and dimmed, that three notifications drop in
 * over. The chips of what it can send to come on the left at the end, over the settings, which dim.
 */

// 1. 0–2.5 s, the settings: a punch-in onto the field landing at 1 s.
const FIELD = beats(2)
const FIELD_IN = FIELD - motion.punchIn.frames
// 2. 2.5–6.5 s, the phone comes up, landing at 2.5 s, and the banners drop on the beats at 2.5, 4 and 5.5 s. The
// settings step back to what the section says, landing at 4 s.
const PHONE_AT = beats(5)
const PHONE_IN = PHONE_AT - motion.punchIn.frames
const SECTION = beats(8)
const SECTION_IN = SECTION - motion.pullBack.frames
const BANNERS = [beats(5), beats(8), beats(11)] as const
// 3. 6.5–8 s, the settings step back and dim, and the chips come on, one a beat.
const CHIPS = beats(13)
const STEP_BACK = CHIPS - motion.pullBack.frames
const CAPTION = beats(12)

/** How much of the field's width its close-up frames, in the app's px: the label, the address and its hint, in the left area. */
const FIELD_WIDTH = 440

/**
 * Where each banner stands under the one before, from the phone's top, in stage px. The first one drops in from above
 * its place: it starts low enough to stay inside the safe area on the way.
 */
const STACK = [40, 288, 536] as const

const PHONE_SCREEN = { x: 0, y: 0, ...PHONE } as const
const DESKTOP_SCREEN = { x: 0, y: 0, ...DESKTOP } as const

export default function NotificationsLong() {
  const frame = useFrame()
  const [world] = useState(openingWorld)
  const [messages] = useState(() => banners(world))
  const safe = useSafeArea()
  // The settings take the left of the safe area and the phone the right, both above the captions and their scrim.
  const above = safe.height - CAMERA_ROOM.long
  const left: Rect = { x: safe.x, y: safe.y, width: 1060, height: above }
  const right: Rect = { x: safe.x + 1120, y: safe.y, width: safe.width - 1120, height: above + 56 }
  // Only the top of the phone is shown: its banners drop in from the top edge.
  const phoneTop: Rect = { x: 0, y: 0, width: PHONE.width, height: 600 }
  // Set well back, so that its coming up is a punch-in.
  const phoneCloser: Rect = { ...phoneTop, height: 500 }
  const closer: Rect = { x: right.x - 64, y: right.y, width: right.width + 64, height: right.height }
  const setBack: Rect = { x: right.x + 96, y: right.y + 128, width: right.width - 192, height: right.height - 256 }

  const settings = useFrameHandle('settings')
  useSettingsOpened(settings)
  // The label and the start of the field under it, closer than the section's text: stepping back to that is a zoom.
  const label = settings.rectInFrame(targets.label)
  const hint = settings.rectInFrame(targets.hint)
  const field = label && hint ? { ...label, width: FIELD_WIDTH, height: hint.y + hint.height - label.y } : null

  const settingsCamera = useCamera('settings', [
    { at: 0, to: targets.dialog, area: left },
    // The field with its label and its hint: where the address goes.
    { at: FIELD_IN, to: field ?? [targets.label, targets.hint], area: left, maxScale: 2.4 },
    // The section's description: when it sends.
    { at: SECTION_IN, to: targets.section, area: left },
    { at: STEP_BACK, to: targets.dialog, area: left },
  ])
  const phoneCamera = useCamera('phone', [
    { at: 0, to: phoneTop, area: setBack },
    { at: PHONE_IN, to: phoneTop, area: right },
    // Closer as the settings step back: the banners widen to the safe area's edge and stay where they are.
    { at: STEP_BACK, to: phoneCloser, area: closer, frames: motion.pullBack.frames },
  ])

  useTimeline([
    { at: FIELD_IN, run: () => playSound('whoosh') },
    { at: PHONE_IN, run: () => playSound('whoosh') },
    { at: SECTION_IN, run: () => playSound('whoosh') },
    { at: STEP_BACK, run: () => playSound('whoosh') },
  ])

  // The phone's pane and the settings' pane on the stage, for what is drawn over them.
  const phone = project(phoneCamera, PHONE_SCREEN)
  const pane = project(settingsCamera, DESKTOP_SCREEN)
  // From the frame before its move, so that the move is seen from its start.
  const shown = interpolate(frame, [PHONE_IN - 1, PHONE_IN - 1 + motion.snap.frames], [0, 1], motion.snap)
  const dimmed = interpolate(frame, [STEP_BACK, CHIPS], [0, 1], motion.pullBack)
  const frames = { world, actor: PERSON, route: `/b/${BOARD}` }
  return (
    <SceneShell
      scrim="bottom"
      caption={
        <>
          <Caption index={0} until={CAPTION} />
          <Caption index={1} from={CAPTION} />
        </>
      }
    >
      <AppFrame id="settings" {...DESKTOP} {...frames} camera={settingsCamera} />
      <div
        style={{
          position: 'absolute',
          left: pane.x,
          top: pane.y,
          width: pane.width,
          height: pane.height,
          borderRadius: radius.md * settingsCamera.scale,
          background: color.dim.dark,
          opacity: dimmed,
        }}
      />
      <div style={{ position: 'absolute', inset: 0, opacity: shown }}>
        <AppFrame id="phone" {...PHONE} {...frames} camera={phoneCamera} />
        <div
          style={{
            position: 'absolute',
            left: phone.x,
            top: phone.y,
            width: phone.width,
            height: phone.height,
            borderRadius: radius.md * phoneCamera.scale,
            background: color.dim.dark,
          }}
        />
      </div>
      {messages.map((banner, i) => (
        <PhoneNotification
          key={banner.title}
          rect={{ ...phone, y: phone.y + STACK[i], height: phone.height - STACK[i] }}
          from={BANNERS[i]}
          {...banner}
        />
      ))}
      <Chips
        items={['ntfy', 'Discord', 'webhook']}
        from={CHIPS}
        stagger={beats(1)}
        center={{ x: left.x + left.width / 2, y: left.y + left.height / 2 }}
      />
    </SceneShell>
  )
}
