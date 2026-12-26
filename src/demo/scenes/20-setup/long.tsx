import { useLayoutEffect, useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import type { Rect } from '../../frame/camera'
import { DESKTOP } from '../../frame/sizes'
import { useCamera, useSafeArea } from '../../frame/use-camera'
import { APP_LAG, useFrameHandle } from '../../frame/use-frame-handle'
import { Callout, Caption, SceneShell, Sheen, Terminal } from '../../kit'
import { useFrame, useTimeline } from '../../stage/clock'
import { beats, interpolate } from '../../stage/motion'
import { motion, radius } from '../../stage/tokens'
import { PERSON } from '../../story/ids'
import { readSetupAgain } from './reread'
import {
  agentsRunning,
  CAMERA_ROOM,
  claudeLoggedIn,
  COMMANDS,
  githubConnected,
  loopsRunning,
  openingWorld,
  ROUTE,
  supervisorReports,
  targets,
} from './shared'

/*
 * The long cut, 8 seconds. 0–3 s: a terminal types the README's three commands. 3–7 s: the cut to the Setup page the
 * script opens, whose steps turn green by world updates, GitHub at 4 s, Claude at 5 s and the agents at 6 s, each
 * after the camera has come to it. At 7 s the header's agents switch goes from a warning to green ("agents on").
 */

// 1. 0–3 s: the commands are typed a character a frame; the first starts before the scene does, so that all three are
// typed by 2.9 s and the last has a breath before the cut.
const TYPED = [-14, beats(3), beats(4)]
// 2. 3–7 s: the cut on the beat, wide; then the camera on each step, landing on the beat its step turns green on.
const CUT = beats(6)
const GITHUB_IN = beats(7) - motion.punchIn.frames
const GITHUB = beats(8)
const CLAUDE_IN = beats(10) - motion.glide.frames
const CLAUDE = beats(10)
const AGENTS_IN = beats(12) - motion.punchIn.frames
const AGENTS = beats(12)
// 3. 7–8 s: the camera on the header, landing at 7 s as the switch turns green.
const HEADER_IN = beats(14) - motion.punchIn.frames
const SWITCH = beats(14)
// Early enough to be up for its reading time before the cut.
const CALLOUT = SWITCH - 16

/*
 * The page is taller than the frame, so it scrolls, as a person would: down to the Claude step while the camera glides
 * to it (the app's `scrollTo` is instant, so the scene moves it a little each frame, from its clock). Px of the app.
 */
const SCROLLED = 428
/**
 * When the agents are up, their step shrinks (its instructions go) and two steps come in under it, so the page is
 * shorter: the scroll moves up with it, to keep the Claude step where it was.
 */
const SCROLLED_AFTER = 198
/** From the top of the agents' step to the top of the Claude step once the agents are up: three steps and their gaps. */
const STEPS_ABOVE_CLAUDE = 212

const scrollAt = (frame: number) =>
  frame >= AGENTS
    ? SCROLLED_AFTER
    : interpolate(frame, [CLAUDE_IN, CLAUDE_IN + motion.glide.frames], [0, SCROLLED], motion.glide)

export default function SetupLong() {
  const frame = useFrame()
  const [world] = useState(openingWorld)
  const app = useFrameHandle('app')
  const safe = useSafeArea()
  const above = safe.height - CAMERA_ROOM.long
  const area: Rect = { ...safe, height: above }

  const scroll = scrollAt(frame)
  useLayoutEffect(() => {
    if (frame >= CLAUDE_IN) app.scrollTo(scroll)
  })

  // Where the Claude step is once the page has scrolled down to it, and the steps above it that turn green with the agents.
  const claude = app.rectInFrame(targets.claude)
  const claudeDown = claude && { ...claude, y: claude.y + scroll - SCROLLED }
  const agentSteps = claudeDown && {
    ...claudeDown,
    y: claudeDown.y - STEPS_ABOVE_CLAUDE,
    height: claudeDown.height + STEPS_ABOVE_CLAUDE,
  }
  const header = app.rectInFrame('header')
  const camera = useCamera('app', [
    { at: 0, to: 'wide', area },
    { at: GITHUB_IN, to: targets.github, area, maxScale: 2 },
    { at: CLAUDE_IN, to: claudeDown ?? 'wide', area, maxScale: 2 },
    { at: AGENTS_IN, to: agentSteps ?? 'wide', area },
    { at: HEADER_IN, to: header ? { ...header, x: header.x + header.width - 460, width: 460 } : 'wide', area },
  ])

  /** A change of the world, and the app reading the setup again, as its poll would. */
  const change = (fn: Parameters<typeof app.update>[0]) => {
    app.update(fn)
    readSetupAgain('app')
  }

  useTimeline([
    { at: TYPED[0] + 14, run: () => playSound('type') },
    { at: TYPED[1], run: () => playSound('type') },
    { at: TYPED[2], run: () => playSound('type') },
    { at: CUT, run: () => playSound('hit') },
    { at: GITHUB_IN, run: () => playSound('whoosh') },
    { at: GITHUB - APP_LAG, run: () => change(githubConnected) },
    { at: GITHUB, run: () => playSound('success') },
    { at: CLAUDE - APP_LAG, run: () => change(claudeLoggedIn) },
    { at: CLAUDE, run: () => playSound('success') },
    { at: AGENTS_IN, run: () => playSound('whoosh') },
    { at: HEADER_IN, run: () => playSound('whoosh') },
    { at: AGENTS - APP_LAG, run: () => change((current) => supervisorReports(agentsRunning(current))) },
    { at: AGENTS, run: () => playSound('success') },
    { at: SWITCH - APP_LAG, run: () => change(loopsRunning) },
    { at: SWITCH, run: () => playSound('success') },
  ])

  const sheens: { rect: Rect | null; from: number }[] = [
    { rect: app.rect(targets.github), from: GITHUB },
    { rect: app.rect(targets.claude), from: CLAUDE },
    { rect: app.rect(targets.agents), from: AGENTS },
  ]
  // In any state: the callout's label is drawn before the switch turns green, and lands as it does.
  const switchRect = app.rect(targets.agentsSwitchAnyState)
  const push = interpolate(frame, [0, CUT], [1, 1.05])
  const terminal: Rect = {
    x: safe.x + (safe.width - 1360) / 2,
    y: safe.y + (above - 380) / 2,
    width: 1360,
    height: 380,
  }
  return (
    <SceneShell
      scrim="bottom"
      caption={
        <>
          <Caption index={0} until={CUT - motion.settle} />
          <Caption index={1} from={CUT} />
        </>
      }
    >
      {/* The app is there from the start, so that it has loaded; it shows from the frame before the cut. */}
      <div style={{ position: 'absolute', inset: 0, visibility: frame >= CUT - 1 ? 'visible' : 'hidden' }}>
        <AppFrame id="app" {...DESKTOP} world={world} actor={PERSON} route={ROUTE} camera={camera} />
      </div>
      {frame < CUT && (
        <div style={{ position: 'absolute', inset: 0, transform: `scale(${push})` }}>
          <Terminal
            rect={terminal}
            title="Terminal"
            size={36}
            // The typing would be most of the second's sounds: the scene plays one at the start of each command.
            sound={false}
            lines={COMMANDS.map((command, i) => ({ at: TYPED[i], type: command }))}
          />
        </div>
      )}
      {sheens.map(
        ({ rect, from }, i) => rect && <Sheen key={i} rect={rect} from={from} corner={radius.sm * camera.scale} />,
      )}
      {switchRect && <Callout text="agents on" rect={switchRect} side="bottom" from={CALLOUT} sound={false} />}
    </SceneShell>
  )
}
