import { useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import { DESKTOP } from '../../frame/sizes'
import { useCamera, useSafeArea } from '../../frame/use-camera'
import { APP_LAG, useFrameHandle } from '../../frame/use-frame-handle'
import { Callout, Caption, Cursor, SceneShell } from '../../kit'
import { useAt, useTimeline } from '../../stage/clock'
import { beats, readFrames } from '../../stage/motion'
import { motion } from '../../stage/tokens'
import { PERSON } from '../../story/ids'
import {
  band,
  CAMERA_ROOM,
  dialog,
  newScroll,
  openingWorld,
  partOf,
  ROUTE,
  RUN_NUMBERS,
  runShot,
  scrollSteps,
  targets,
  useDialogLoaded,
} from './shared'

/*
 * The long cut, 12 seconds: a finished ticket opens on its description and the plan its agent posted; a run record is
 * opened by a click, its numbers are called out, and the dialog scrolls down to its tool calls; a failed run, in red; a
 * screenshot, opened large. The camera frames a band of the dialog and the scene scrolls the content into it, smoothly,
 * one step a frame.
 */

/** A callout's `from` for its label to land on `beat`, and the `until` that leaves it up for its reading time. */
const landing = (beat: number) => beat - motion.draw.frames - motion.land
const shown = (from: number, text: string) =>
  from + readFrames(text) + motion.draw.frames + motion.land + motion.exit.frames

// 1. 0–3 s: close on the dialog's top from the cut; the plan scrolled up by 1.5 s.
const SCROLL_PLAN = beats(2)
const PLAN_AT = landing(beats(3))
const PLAN_TEXT = "the agent's plan"
// 2. 3–8 s: the run record scrolled up; the cursor opens it at 3.5 s; closer on it, its time, turns and cost one a beat
// from 4 s; at 6.5 s down to its tool calls, a little wider.
const SCROLL_RUN = beats(6)
const OPEN = beats(7)
const PUNCH_B = beats(8) - motion.punchIn.frames
const NUMBERS_AT = [beats(8), beats(9), beats(10)].map(landing)
const TOOL_CALLS = beats(13)
// 3. 8–10 s: up to the failed run, closer, in red.
const SCROLL_FAILED = beats(16)
const PUNCH_C = beats(17) - motion.punchIn.frames
const FAILED_AT = landing(beats(17))
const FAILED_TEXT = 'failed runs stand out'
const FAILED_UNTIL = shown(FAILED_AT, FAILED_TEXT)
// 4. 10–12 s: down to the screenshot; the cursor opens it at 11 s, and the camera pulls back to see it large.
const SCROLL_SHOT = beats(20) + 3
const VIEW = beats(22)
const PULL_B = beats(23) - motion.pullBack.frames

/*
 * Sounds: 3 slide-stone (caption), 20 whoosh, 45 pop (plan), 78 slide-stone (caption), 105 click, 110 whoosh, 120,
 * 135 and 150 pop, 195 whoosh, 245 whoosh, 255 error (the failed run's callout), 330 click, 331 whoosh.
 */

export default function TicketLong() {
  const [world] = useState(openingWorld)
  const [scroll] = useState(newScroll)
  const app = useFrameHandle('app')
  useDialogLoaded(app)
  const safe = useSafeArea()
  const above = { ...safe, height: safe.height - CAMERA_ROOM.long }
  const box = app.rectInFrame(dialog)
  const line = app.rectInFrame(targets.run)
  const camera = useCamera('app', [
    // It opens close on the dialog's top (the scenes around it open wide): title, description and checklist; then the
    // plan, scrolled into the same band.
    { at: 0, to: box ? band(box, 360) : null, area: above },
    // The run's line and what unfolds under it: the final message.
    { at: PUNCH_B, to: line ? runShot(line, 640, 300) : targets.run, area: above, maxScale: 2.6 },
    // The tool calls, scrolled up into the dialog's band.
    { at: TOOL_CALLS, to: box ? band(box, 360) : dialog, area: above },
    // The failed run, scrolled to 90 px below the header, and the rows around it.
    { at: PUNCH_C, to: box ? band(box, 300, 10, 640) : dialog, area: above },
    // The screenshot, opened over the whole app.
    { at: PULL_B, to: 'wide' },
  ])

  useTimeline([
    ...scrollSteps(app, scroll, { at: SCROLL_PLAN, frames: beats(1), target: targets.plan, y: 110 }),
    ...scrollSteps(app, scroll, { at: SCROLL_RUN, frames: beats(1), target: targets.run, y: 60 }),
    ...scrollSteps(app, scroll, { at: TOOL_CALLS, frames: beats(1), target: targets.toolCalls, y: 30 }),
    ...scrollSteps(app, scroll, { at: SCROLL_FAILED, frames: beats(1), target: targets.failedRun, y: 90 }),
    ...scrollSteps(app, scroll, { at: SCROLL_SHOT, frames: beats(1), target: targets.screenshot, y: 170 }),
    ...[PUNCH_B, TOOL_CALLS, PUNCH_C, PULL_B].map((at) => ({ at, run: () => playSound('whoosh') })),
  ])
  useAt(OPEN - APP_LAG, () => app.click(targets.run))
  useAt(VIEW - APP_LAG, () => app.click(targets.screenshot))

  const plan = app.rect(targets.plan)
  const run = app.rect(targets.run)
  const failed = app.rect(targets.failedRun)
  const shot = app.rect(targets.screenshot)
  return (
    <SceneShell
      scrim="bottom"
      scrimUntil={PULL_B + motion.pullBack.frames}
      caption={
        <>
          <Caption index={0} until={beats(5) - 4} />
          <Caption index={1} from={beats(5)} until={SCROLL_SHOT} />
        </>
      }
    >
      <AppFrame id="app" {...DESKTOP} world={world} route={ROUTE} actor={PERSON} camera={camera} />
      {plan && <Callout text={PLAN_TEXT} rect={plan} side="top" from={PLAN_AT} until={shown(PLAN_AT, PLAN_TEXT)} />}
      {run && <Cursor path={[{ at: OPEN, to: run, click: true }]} until={PUNCH_B + motion.punchIn.frames} />}
      {/* The three numbers of one run stay up together once they have landed: one thing to read beside the caption. */}
      {run &&
        RUN_NUMBERS.map(({ text, part, side }, i) => (
          <Callout
            key={text}
            text={text}
            rect={partOf(run, part)}
            side={side}
            from={NUMBERS_AT[i]}
            until={TOOL_CALLS}
          />
        ))}
      {failed && (
        <Callout text={FAILED_TEXT} rect={failed} side="top" from={FAILED_AT} until={FAILED_UNTIL} sound="error" />
      )}
      {shot && <Cursor path={[{ at: VIEW, to: shot, click: true }]} until={PULL_B + motion.pullBack.frames} />}
    </SceneShell>
  )
}
