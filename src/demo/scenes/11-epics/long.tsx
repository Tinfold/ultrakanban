import { useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import { around, type Rect } from '../../frame/camera'
import { DESKTOP } from '../../frame/sizes'
import { useCamera, useSafeArea } from '../../frame/use-camera'
import { APP_LAG, useFrameHandle } from '../../frame/use-frame-handle'
import { Callout, Caption, Cursor, SceneShell } from '../../kit'
import { useFrame, useTimeline } from '../../stage/clock'
import { beats, interpolate } from '../../stage/motion'
import { motion } from '../../stage/tokens'
import { BOARD, PERSON } from '../../story/ids'
import {
  barShot,
  BLOCKED,
  BLOCKER,
  CAMERA_ROOM,
  claim,
  claimAndRun,
  columnsShot,
  GROWTH,
  merge,
  openingWorld,
  PARENT,
  PARENT_AGENT,
  SUBTICKETS,
  targets,
} from './shared'

/*
 * The long cut, 10 seconds: the epic bar (the "Offline mode" epic grows as two tickets reach Done) and a click that
 * shows only its tickets; a parent whose sub-ticket count goes 1/3, 2/3, 3/3 before an agent comes back to it; and a
 * card blocked by #67, which merges, so that the mark goes and an agent claims the card. Every change is a world
 * update, as the server's would be.
 */

// 1. 0–3.5 s: wide and turned, then in on the bar, landing at 1 s; two merges, a beat apart; the click at 2 s shows only
// the epic's tickets, the camera pulling back to them as the board answers, landing at 2.5 s.
const PUNCH_IN = beats(2) - motion.punchIn.frames
const GROWTHS = [beats(2), beats(3)]
const CLICK = beats(4)
const FILTER_SHOT = beats(5) - motion.pullBack.frames
// 2. 3.5–7 s: the cut at 3.5 s to the parent, unfiltered (a click the film doesn't show); its count at 4.5 and 5 s; an
// agent comes back at 6 s, the card going to In Progress with its run line.
const CUT = beats(7)
const COUNTS = [beats(9), beats(10)]
const RUN = beats(12)
// 3. 7–10 s: in on the blocked card, landing at 7.5 s; #67 merges at 8 s and the mark goes with it; an agent claims the
// card at 8.5 s.
const CLOSER = beats(15) - motion.punchIn.frames
const MERGE = beats(16)
const CLAIM = beats(17)

/** The callouts, in frames: each up for its reading time and its arrival and exit (`readFrames + 13`). */
const PARENT_CALLOUT = { from: CUT + 3, until: CUT + 3 + 109 }
const BLOCKED_CALLOUT = { from: MERGE - 9, until: MERGE - 9 + 64 }

export default function EpicsLong() {
  const frame = useFrame()
  const [world] = useState(openingWorld)
  const app = useFrameHandle('app')
  const safe = useSafeArea()
  const above = { ...safe, height: safe.height - CAMERA_ROOM.long }
  // The blocked card stands in the right of the stage, with Backlog's empty column on its left for the callout.
  const right = { ...above, x: above.x + Math.round(above.width * 0.42), width: Math.round(above.width * 0.58) }
  const [epicAt, setEpicAt] = useState<Rect | null>(null)
  // Measured while the board is whole: with the filter on the parent isn't there, and the camera would wait for it.
  const [parentShot, setParentShot] = useState<Rect | null>(null)
  const bar = barShot(app, 640)
  const columns = columnsShot(app)
  const camera = useCamera('app', [
    { at: 0, to: 'wide', area: above },
    // The epic bar from its label to the third chip: the progress of each.
    { at: PUNCH_IN, to: bar ?? 'wide', area: above },
    // Todo to Review, from their tops: what is left of the board with the filter on.
    { at: FILTER_SHOT, to: columns ?? 'wide', area: above },
    // The parent in Todo and the top of In Progress, where it goes: a hard cut, the board unfiltered.
    { at: CUT, to: parentShot ?? 'wide', area: above, move: 'cut', maxScale: 2.4 },
    // The blocked card: its badges, the mark and its avatar.
    { at: CLOSER, to: targets.card(BLOCKED.number), area: right },
  ])
  // Turned at first; flat once the camera has landed on the bar, before the cursor and the callouts point at the app.
  const tilt = interpolate(frame, [beats(0.5), PUNCH_IN + motion.punchIn.frames], [1, 0], motion.glide)

  useTimeline([
    {
      at: beats(1),
      run: () =>
        setParentShot(
          around([app.rectInFrame(targets.card(PARENT.number)), app.rectInFrame(targets.inProgressHeader)]),
        ),
    },
    { at: PUNCH_IN, run: () => playSound('whoosh') },
    ...GROWTH.map((id, i) => ({ at: GROWTHS[i] - APP_LAG, run: () => app.update(merge(id)) })),
    ...GROWTHS.map((at) => ({ at, run: () => playSound('success') })),
    { at: CLICK - beats(1), run: () => setEpicAt(app.rect(targets.epic)) },
    // A click is drawn on the frame it is made on (a world update, on the one after: `APP_LAG`).
    { at: CLICK, run: () => app.click(targets.epic) },
    { at: FILTER_SHOT, run: () => playSound('whoosh') },
    // The same chip again, out of the camera's sight: the filter goes as the camera cuts.
    { at: CUT, run: () => app.click(targets.epic) },
    { at: CUT, run: () => playSound('hit') },
    ...SUBTICKETS.map((id, i) => ({ at: COUNTS[i] - APP_LAG, run: () => app.update(merge(id)) })),
    { at: COUNTS[0], run: () => playSound('tick') },
    { at: COUNTS[1], run: () => playSound('success') },
    { at: RUN - APP_LAG, run: () => app.update(claimAndRun(PARENT.id, PARENT_AGENT)) },
    { at: RUN, run: () => playSound('slide-metal') },
    { at: CLOSER, run: () => playSound('whoosh') },
    { at: MERGE - APP_LAG, run: () => app.update(merge(BLOCKER.id)) },
    { at: MERGE, run: () => playSound('success') },
    { at: CLAIM - APP_LAG, run: () => app.update(claim(BLOCKED.id, BLOCKED.agent)) },
    { at: CLAIM, run: () => playSound('pop') },
  ])

  const parent = app.rect(targets.card(PARENT.number))
  const blocked = app.rect(targets.card(BLOCKED.number))
  return (
    <SceneShell
      scrim="bottom"
      caption={
        <>
          <Caption index={0} until={beats(4)} />
          <Caption index={1} from={beats(11)} />
        </>
      }
    >
      <AppFrame
        id="app"
        {...DESKTOP}
        world={world}
        route={`/b/${BOARD}`}
        actor={PERSON}
        camera={camera}
        tilt={{ x: 6 * tilt, y: -12 * tilt }}
        // Centred on In Progress, the frame shows Todo, In Progress and Review whole.
        scrollTo={targets.inProgress}
      />
      {epicAt && <Cursor path={[{ at: CLICK, to: epicAt, click: true }]} until={FILTER_SHOT + beats(1)} />}
      {parent && (
        <Callout text="the agent comes back when they are all done" rect={parent} side="top" {...PARENT_CALLOUT} />
      )}
      {blocked && (
        <Callout text="blockers clear by themselves" rect={blocked} side="left" sound={false} {...BLOCKED_CALLOUT} />
      )}
    </SceneShell>
  )
}
