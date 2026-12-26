import { playSound } from '../../audio/cues'
import type { Rect } from '../../frame/camera'
import { useSafeArea } from '../../frame/use-camera'
import { Caption, SceneShell, Terminal } from '../../kit'
import { useFrame, useTimeline } from '../../stage/clock'
import { beats, interpolate, spring } from '../../stage/motion'
import { FPS } from '../../config'
import { color, motion, space } from '../../stage/tokens'
import { useTheme } from '../../kit/theme'
import { CAMERA_ROOM, CLONE_URL, COMMANDS } from './shared'

/*
 * The short cut, 2 seconds: a terminal, close. The three commands appear whole, one a beat, and at 1.5 s the board is
 * up: the success line, a green check mark and the sound of it. Nothing needs the sound to be understood.
 */

/** The commands, one per beat from the first frame, and the moment the script is done. */
const SHOWN = [0, beats(1), beats(2)]
const DONE = beats(3)

export default function SetupShort() {
  const frame = useFrame()
  const safe = useSafeArea()
  const above = safe.height - CAMERA_ROOM.short
  // The terminal and the check mark under it, in the middle of the room above the caption. Narrower than the safe area,
  // so that the clone address keeps to one line and the slow push stays inside it.
  const size = 176
  const width = 820
  const height = 360
  const gap = space(8)
  const top = safe.y + (above - height - gap - size) / 2
  const terminal: Rect = { x: safe.x + (safe.width - width) / 2, y: top, width, height }

  useTimeline([
    ...SHOWN.map((at) => ({ at, run: () => playSound('type') })),
    { at: DONE, run: () => playSound('success') },
  ])

  // The slow push, and the check mark's pop.
  const push = interpolate(frame, [0, beats(4)], [1, 1.04])
  const pop = spring({ frame: frame - (DONE - motion.land), fps: FPS })
  const center = { x: safe.x + safe.width / 2, y: top + height + gap + size / 2 }
  return (
    <SceneShell scrim="bottom" caption={<Caption index={0} stagger={1} />}>
      <div
        style={{
          position: 'absolute',
          inset: 0,
          transform: `scale(${push})`,
          transformOrigin: `${center.x}px ${top + (height + gap + size) / 2}px`,
        }}
      >
        <Terminal
          rect={terminal}
          title="Terminal"
          // Arriving since before the cut, so that the cut lands on it rising in, not on an empty stage.
          from={-motion.land}
          size={28}
          sound={false}
          lines={[
            // The clone address alone fills a line of the phone's terminal: the command goes on with a backslash, as in a
            // shell, so that no line breaks inside the address.
            { at: SHOWN[0], print: '$ git clone \\' },
            { at: SHOWN[0], print: `    ${CLONE_URL}` },
            ...COMMANDS.slice(1).map((command, i) => ({ at: SHOWN[i + 1], print: `$ ${command}` })),
            { at: DONE, print: 'Ready at http://localhost:4317', tone: 'success' as const },
          ]}
        />
        <Check center={center} size={size} frame={frame} at={DONE - motion.land} scale={pop} />
      </div>
    </SceneShell>
  )
}

function Check({
  center,
  size,
  frame,
  at,
  scale,
}: {
  center: { x: number; y: number }
  size: number
  frame: number
  at: number
  scale: number
}) {
  const theme = useTheme()
  const draw = interpolate(frame, [at, at + motion.snap.frames], [1, 0], { easing: motion.snap.easing })
  const opacity = interpolate(frame, [at, at + motion.focus.frames], [0, 1], { easing: motion.focus.easing })
  if (frame < at) return null
  return (
    <svg
      data-kit="check"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color.success[theme]}
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{
        position: 'absolute',
        left: center.x - size / 2,
        top: center.y - size / 2,
        opacity,
        transform: `scale(${scale})`,
      }}
    >
      <circle cx="12" cy="12" r="10" />
      <path d="M7.5 12.5l3 3 6-7" pathLength={1} strokeDasharray={1} strokeDashoffset={draw} />
    </svg>
  )
}
