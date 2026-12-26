import { useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import type { Rect } from '../../frame/camera'
import { PHONE } from '../../frame/sizes'
import { useCamera, useSafeArea } from '../../frame/use-camera'
import { useFrameHandle } from '../../frame/use-frame-handle'
import { Callout, Caption, Counter, SceneShell } from '../../kit'
import { glassPanel } from '../../kit/panel'
import { panelMotion } from '../../kit/presence'
import { useCut, useFrame, useTimeline } from '../../stage/clock'
import { beats } from '../../stage/motion'
import { motion, space } from '../../stage/tokens'
import { BOARD, PERSON, PLAN } from '../../story/ids'
import { CAMERA_ROOM, draftedWorld, GOAL, handlers, openingWorld, PLAN_TITLE, TICKETS_ROUTE, targets } from './shared'

/*
 * The short cut, 4 seconds: on a phone, `p` opens the plan form, the camera punches in on it at 0.5 s and the title and
 * the goal type themselves, done by 1.5 s. On the bar line at 2 s a hard cut to the plan the agent drafted, on its
 * Tickets tab: how many tickets, epics and waves.
 */

/** `p` a frame in: pressed on frame 0, the form's first frame came out a little different from one render to the next. */
const PRESS = 1
const FORM = beats(1)
const TITLE_FROM = FORM
const GOAL_FROM = FORM + 4
/** The hard cut to the plan's page. */
const CUT = beats(4)
const STAGGER = 6
/** The callouts' labels land on the beat after the cut, and a few frames later. */
const EPICS = CUT + beats(1) - motion.draw.frames - motion.land
const WAVES = EPICS + STAGGER

/** Typing: three characters a frame for the title, two for the goal, so that it is done by 1.5 s. */
const TITLE_STEPS = Array.from({ length: Math.ceil(PLAN_TITLE.length / 3) }, (_, i) => ({
  at: TITLE_FROM + i,
  n: Math.min(PLAN_TITLE.length, 3 * (i + 1)),
}))
const GOAL_STEPS = Array.from({ length: Math.ceil(GOAL.length / 2) }, (_, i) => ({
  at: GOAL_FROM + i,
  n: Math.min(GOAL.length, 2 * (i + 1)),
}))
const TYPE_SOUNDS = [beats(2), beats(3) - 3]

/**
 * The form's title and goal in the phone frame's px, once it has opened. A rectangle, not a target: the punch-in starts
 * before the form has finished opening, while it is still growing into place.
 */
const TITLE_AND_GOAL: Rect = { x: 16, y: 210, width: 399, height: 200 }
/**
 * The plan's numbers in the phone frame's px, with the page scrolled to them (`scrollTo` puts its sizes in the
 * middle). A rectangle, because the first shot is made before that scroll.
 */
const STATS: Rect = { x: 15, y: 243, width: 405, height: 180 }

/** How many tickets the draft proposes. */
const TICKET_COUNT = draftedWorld().planDetails![PLAN].revisions[0].proposal.tickets.length

/** The stage px at the top of the safe area that the counter stands in, over the plan's numbers. */
const COUNTER_ROOM = space(22)

export default function PlanDraftShort() {
  const [world] = useState(openingWorld)
  const [planWorld] = useState(draftedWorld)
  const app = useFrameHandle('app')
  const plan = useFrameHandle('plan')
  const frame = useFrame()
  const { safe: margins } = useCut()
  const safe = useSafeArea()
  const above = { ...safe, height: safe.height - CAMERA_ROOM.short }
  const belowCounter = { ...above, y: above.y + COUNTER_ROOM, height: above.height - COUNTER_ROOM }
  const camera = useCamera('app', [
    { at: 0, to: 'wide' },
    { at: FORM - motion.punchIn.frames, to: TITLE_AND_GOAL, area: above },
  ])
  const planCamera = useCamera('plan', [
    { at: 0, to: 'wide' },
    // The plan's numbers, close, as the callouts come.
    { at: CUT + beats(1) - motion.punchIn.frames, to: STATS, area: belowCounter },
  ])

  useTimeline([
    { at: PRESS, run: () => app.press('p') },
    { at: 0, run: () => plan.scrollTo({ text: 'sizes' }) },
    { at: FORM - motion.punchIn.frames, run: () => playSound('whoosh') },
    ...TITLE_STEPS.map(({ at, n }) => ({ at, run: () => app.type(targets.title, PLAN_TITLE, n) })),
    ...GOAL_STEPS.map(({ at, n }) => ({ at, run: () => app.type(targets.goal, GOAL, n) })),
    ...TYPE_SOUNDS.map((at) => ({ at, run: () => playSound('type') })),
    { at: CUT, run: () => playSound('hit') },
    { at: CUT + beats(1) - motion.punchIn.frames, run: () => playSound('whoosh', { gain: 0.6 }) },
  ])

  const cut = frame >= CUT
  const epics = cut ? plan.rect(targets.epicsStat) : null
  const waves = cut ? plan.rect(targets.wavesStat) : null
  return (
    <SceneShell scrim="bottom" caption={<Caption index={0} />}>
      <div style={{ position: 'absolute', inset: 0, opacity: cut ? 0 : 1 }}>
        <AppFrame
          id="app"
          {...PHONE}
          world={world}
          handlers={handlers}
          route={`/b/${BOARD}`}
          actor={PERSON}
          camera={camera}
        />
      </div>
      {/* The plan's page is there from the start, so that it has loaded, and seen from the cut. */}
      <div style={{ position: 'absolute', inset: 0, opacity: cut ? 1 : 0 }}>
        <AppFrame id="plan" {...PHONE} world={planWorld} route={TICKETS_ROUTE} actor={PERSON} camera={planCamera} />
      </div>
      {cut && (
        <div
          style={{
            position: 'absolute',
            top: margins.top,
            left: margins.left,
            right: margins.right,
            height: COUNTER_ROOM,
            display: 'grid',
            placeItems: 'center',
          }}
        >
          {/* On glass, as a callout is: it stands over the top of the plan's page. */}
          <div
            style={{ ...glassPanel('dark'), padding: `${space(1)}px ${space(4)}px`, ...panelMotion(frame - CUT, 0) }}
          >
            <Counter
              value={TICKET_COUNT}
              format={(n) => `${Math.round(n)} tickets`}
              from={CUT}
              size={72}
              sound={false}
            />
          </div>
        </div>
      )}
      {epics && <Callout text="epics" rect={epics} side="top" from={EPICS} />}
      {/* Silent: its pop would be the fourth sound of the second after the cut. */}
      {waves && <Callout text="waves" rect={waves} side="bottom" from={WAVES} sound={false} />}
    </SceneShell>
  )
}
