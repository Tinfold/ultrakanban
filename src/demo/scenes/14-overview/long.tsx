import { useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import type { Rect } from '../../frame/camera'
import { DESKTOP } from '../../frame/sizes'
import { useCamera, useSafeArea } from '../../frame/use-camera'
import { useFrameHandle } from '../../frame/use-frame-handle'
import { Caption, Cursor, Ring, SceneShell } from '../../kit'
import { useTimeline } from '../../stage/clock'
import { beats, interpolate } from '../../stage/motion'
import { motion } from '../../stage/tokens'
import { PERSON } from '../../story/ids'
import { ATTENTION, CAMERA_ROOM, ENTRY_WIDTH, openingWorld, ROUTE, SHOTS, targets } from './shared'

/*
 * The long cut, 8 seconds: the overview as a person walks through it. Close on the needs-attention list from the cut, a ring on each of its three entries on the beats at 1, 1.5 and 2 s; out to the tabs, and real clicks on two
 * of them: Agents & boards at 3.5 s (who works on what, with time worked and tickets finished), Activity at 6 s (the charts, then
 * the feed scrolling) and Agents & boards again at 7 s, scrolled to the boards' counts. Every click is the app's own.
 */

// 1. 0–3 s: close on the list; the rings; the pull-back landing at 3 s.
const RINGS = [beats(2), beats(3), beats(4)]
const RINGS_END = beats(5) + 1
const OUT_TO_TABS = beats(6) - motion.pullBack.frames
// 2. 3–5.5 s: the click on Agents at 3.5 s; the cards, close, landing at 4.5 s; the pull-back landing at 5.5 s.
const AGENTS = beats(7)
const IN_ON_AGENTS = beats(9) - motion.punchIn.frames
const OUT_AGAIN = beats(11) - motion.pullBack.frames
// 3. 5.5–7 s: the click on Activity at 6 s, its caption; the camera in on the charts, landing at 6.5 s, as the page
// scrolls down to the feed, a step a frame over 12 frames; the click back on Agents & boards at 7 s.
const ACTIVITY = beats(12)
const IN_ON_ACTIVITY = beats(13) - motion.punchIn.frames
const SCROLL = beats(13)
const SCROLL_STEPS = 12
const BOARDS = beats(14)
// 4. 7–8 s: the Boards table, close, landing at 7.5 s.
const IN_ON_BOARDS = beats(15) - motion.punchIn.frames

/** How far the Activity page scrolls, in the app's px: the charts go and the feed comes. */
const SCROLL_TO = 480
/** And the Agents & boards page, to its end: the boards' table. */
const SCROLL_TO_BOARDS = 241

export default function OverviewLong() {
  const [world] = useState(openingWorld)
  const app = useFrameHandle('app')
  const safe = useSafeArea()
  // Where the camera puts what a beat is about: above the captions and their scrim.
  const above: Rect = { ...safe, height: safe.height - CAMERA_ROOM.long }
  const section = app.rectInFrame(targets.attention)
  const camera = useCamera('app', [
    // It opens close on the list (the scene before it opens wide, tilted): from its title to its third entry, and as
    // wide as their text.
    { at: 0, to: section ? { ...section, width: SHOTS.listWidth } : null, area: above },
    // The tabs and the page beside them, to click in.
    { at: OUT_TO_TABS, to: SHOTS.page, area: above },
    // The first two agents' cards, with what each has worked and finished.
    { at: IN_ON_AGENTS, to: SHOTS.agents, area: above },
    { at: OUT_AGAIN, to: SHOTS.page, area: above },
    // The page beside the tabs, left-aligned: the charts, and the feed that scrolls up under them.
    { at: IN_ON_ACTIVITY, to: SHOTS.activity, area: above },
    { at: IN_ON_BOARDS, to: SHOTS.boards, area: above },
  ])
  // Turned at first; flat before the camera punches in and the rings point at the app.

  useTimeline([
    { at: OUT_TO_TABS, run: () => playSound('whoosh') },
    { at: AGENTS, run: () => app.click(targets.tab('agents')) },
    { at: IN_ON_AGENTS, run: () => playSound('whoosh') },
    { at: OUT_AGAIN, run: () => playSound('whoosh') },
    { at: ACTIVITY, run: () => app.click(targets.tab('activity')) },
    { at: IN_ON_ACTIVITY, run: () => playSound('whoosh') },
    ...Array.from({ length: SCROLL_STEPS }, (_, i) => ({
      at: SCROLL + i + 1,
      run: () => app.scrollTo(Math.round(interpolate(i + 1, [0, SCROLL_STEPS], [0, SCROLL_TO], motion.glide))),
    })),
    { at: BOARDS, run: () => app.click(targets.tab('agents')) },
    ...Array.from({ length: SCROLL_STEPS }, (_, i) => ({
      at: BOARDS + i + 3,
      run: () => app.scrollTo(Math.round(interpolate(i + 1, [0, SCROLL_STEPS], [0, SCROLL_TO_BOARDS], motion.glide))),
    })),
    { at: IN_ON_BOARDS, run: () => playSound('whoosh') },
  ])

  // The cursor's stops are the tabs, where they are on this frame: the camera is still while it clicks.
  const [agentsTab, activityTab] = ['agents', 'activity'].map((id) => app.rect(targets.tab(id)))
  // Each entry of the list: its avatar and its text, not the time at the far end of the row.
  const entries = ATTENTION.map((entry) => {
    const row = app.rect(targets.entry(entry.id))
    return row && { ...row, width: Math.min(row.width, ENTRY_WIDTH * camera.scale) }
  })
  return (
    <SceneShell
      scrim="bottom"
      caption={
        <>
          <Caption index={0} until={beats(6)} />
          <Caption index={1} from={ACTIVITY} />
        </>
      }
    >
      <AppFrame id="app" {...DESKTOP} world={world} route={ROUTE} actor={PERSON} camera={camera} />
      {entries.map(
        (rect, i) =>
          rect && (
            <Ring
              key={ATTENTION[i].id}
              rect={rect}
              from={RINGS[i]}
              until={i < RINGS.length - 1 ? RINGS[i + 1] : RINGS_END}
            />
          ),
      )}
      {agentsTab && activityTab && (
        <Cursor
          path={[
            { at: AGENTS, to: agentsTab, click: true },
            { at: ACTIVITY, to: activityTab, click: true },
            { at: BOARDS, to: agentsTab, click: true },
          ]}
          until={BOARDS + beats(1)}
        />
      )}
    </SceneShell>
  )
}
