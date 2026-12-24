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
import { BOARD, PERSON, TICKETS } from '../../story/ids'
import {
  CAMERA_ROOM,
  draftStep,
  drafted,
  GOAL,
  handlers,
  openingWorld,
  PLAN_TITLE,
  TICKETS_ROUTE,
  targets,
  topOf,
} from './shared'

/** The left part of a rectangle, `width` px of it. */
const leftOf = (rect: Rect, width: number): Rect => ({ ...rect, width: Math.min(rect.width, width) })

/*
 * The long cut, 14 seconds: the plan form opens with `p` and the goal types itself; the plan lands in the board's
 * violet lane and drafts while the board stays as it was; then its page: the write-up, and the tickets it proposes.
 */

// 1. 0–4.5 s: wide and tilted; `p` on the beat at 1 s opens the form, the camera punches in on it at 2 s, the title and
// the goal type themselves, and ⌘↵ sends it on the beat at 4 s.
const PRESS = beats(2)
const FORM = beats(4)
const TITLE_FROM = FORM + 1
const GOAL_FROM = beats(5)
const SUBMIT = beats(8)
// 2. 4.5–8 s: the camera lands on the lane and the top of the backlog at 4.5 s; the run's step changes at 5.5 s, the
// draft arrives at 7 s.
const LANE = beats(9)
const STEP = beats(11)
const READY = beats(14)
// 3. 8–14 s: the cursor opens the plan on the bar line at 8 s, its write-up scrolls by, the Tickets tab comes at 9 s and
// the camera lands on its first ticket at 9.5 s: two callouts. At 11.5 s it is on three more tickets: two more.
const OPEN = beats(16)
const SCROLL_FROM = OPEN + 6
const SCROLL_UNTIL = beats(18) - 4
const TICKETS_TAB = beats(18)
const FIRST_PAIR = beats(19)
const SECOND_PAIR = beats(23)

/** Between the two callouts of a pair, so that their sounds don't fall on one frame. */
const STAGGER = 6

/** How far down the write-up scrolls, in the app's px. */
const SCROLL_DEPTH = 1100
/**
 * Where the Tickets tab is scrolled to: its first epic just under the page's header, so that the first ticket, open,
 * and the three after it fit in the frame.
 */
const TICKETS_TOP = 620
/** The scroll's frames, a step each. */
const SCROLL_STEPS = Array.from({ length: SCROLL_UNTIL - SCROLL_FROM + 1 }, (_, i) => SCROLL_FROM + i)

/** Typing: a character a frame for the title, two for the goal, so it is done before 4 s. */
const TITLE_STEPS = Array.from({ length: PLAN_TITLE.length }, (_, i) => ({ at: TITLE_FROM + i, n: i + 1 }))
const GOAL_STEPS = Array.from({ length: Math.ceil(GOAL.length / 2) }, (_, i) => ({
  at: GOAL_FROM + i,
  n: Math.min(GOAL.length, 2 * (i + 1)),
}))
/** A key's sound every few characters, a beat apart. */
const TYPE_SOUNDS = [FORM + 5, GOAL_FROM, GOAL_FROM + beats(1)]

/** How much of the form the camera frames: the title and the goal. */
const FORM_TOP = 300
/**
 * How much of the lane and the backlog: their headers and first cards. Low enough that the shot is closer than the
 * form's by 15 % or more, so that it counts as a zoom; the plan's run line is 30 px high at its scale.
 */
const LANE_TOP = 240
/**
 * How much of the first ticket's width the camera frames: its title, its meta line and its checklist, which stand on
 * its left. The whole row is a pull-back away, with the three tickets after it.
 */
const ROW_LEFT = 600

const FIRST = TICKETS.localStore
const SECOND = [TICKETS.appShell, TICKETS.offlineQueue, TICKETS.offlineBadge] as const

export default function PlanDraftLong() {
  const [world] = useState(openingWorld)
  const app = useFrameHandle('app')
  const frame = useFrame()
  const safe = useSafeArea()
  const above = { ...safe, height: safe.height - CAMERA_ROOM.long }
  const dialog = app.rectInFrame(targets.dialog)
  const laneAndBacklog = around([app.rectInFrame(targets.lane), app.rectInFrame(targets.backlog)])
  const firstTicket = around([app.rectInFrame(targets.epicName), app.rectInFrame(targets.checklist(FIRST))])
  const nextTickets = around(SECOND.map((key) => app.rectInFrame(targets.row(key))))
  const camera = useCamera('app', [
    { at: 0, to: 'wide' },
    // The form's title and goal, as it opens.
    { at: FORM - motion.punchIn.frames, to: dialog ? topOf(dialog, FORM_TOP) : targets.dialog, area: above },
    // The lane, with the plan in it, and the board's first column beside it.
    {
      at: LANE - motion.punchIn.frames,
      to: laneAndBacklog ? topOf(laneAndBacklog, LANE_TOP) : targets.lane,
      area: above,
    },
    // The plan's page, whole. From here on there are no captions, so the shots have the whole safe area.
    { at: OPEN, to: 'wide', move: 'cut' },
    // The first epic and its first ticket, open on its checklist.
    {
      at: FIRST_PAIR - motion.punchIn.frames,
      to: firstTicket ? leftOf(firstTicket, ROW_LEFT) : targets.row(FIRST),
      area: safe,
    },
    // Three more tickets: their models and what they wait for.
    { at: SECOND_PAIR - motion.glide.frames, to: nextTickets ?? targets.row(SECOND[0]), area: safe },
  ])
  const tilt = interpolate(frame, [0, FORM - motion.punchIn.frames - motion.settle], [1, 0], motion.glide)

  useTimeline([
    { at: PRESS - APP_LAG, run: () => app.press('p') },
    { at: FORM - motion.punchIn.frames, run: () => playSound('whoosh') },
    ...TITLE_STEPS.map(({ at, n }) => ({ at, run: () => app.type(targets.title, PLAN_TITLE, n) })),
    ...GOAL_STEPS.map(({ at, n }) => ({ at, run: () => app.type(targets.goal, GOAL, n) })),
    ...TYPE_SOUNDS.map((at) => ({ at, run: () => playSound('type') })),
    { at: SUBMIT - APP_LAG, run: () => app.press('Enter', { meta: true }) },
    { at: LANE - motion.punchIn.frames, run: () => playSound('whoosh') },
    { at: STEP - APP_LAG, run: () => app.update(draftStep(1)) },
    { at: STEP, run: () => playSound('tick') },
    { at: READY - APP_LAG, run: () => app.update(drafted) },
    { at: READY, run: () => playSound('pop') },
    { at: OPEN - APP_LAG, run: () => app.click(targets.planCard) },
    { at: OPEN, run: () => playSound('hit') },
    ...SCROLL_STEPS.map((at) => ({
      at,
      run: () => app.scrollTo(interpolate(at, [SCROLL_FROM, SCROLL_UNTIL], [0, SCROLL_DEPTH], motion.glide)),
    })),
    // The tab and its scroll in one go: the page keeps its scroll from one tab to the other.
    { at: TICKETS_TAB - APP_LAG, run: () => app.navigate(TICKETS_ROUTE) },
    { at: TICKETS_TAB - APP_LAG, run: () => app.scrollTo(TICKETS_TOP) },
    { at: TICKETS_TAB, run: () => playSound('hit', { gain: 0.6 }) },
    { at: TICKETS_TAB + 1, run: () => app.click(targets.open(FIRST)) },
    { at: FIRST_PAIR - motion.punchIn.frames, run: () => playSound('whoosh') },
    { at: SECOND_PAIR - motion.glide.frames, run: () => playSound('whoosh', { gain: 0.6 }) },
  ])

  const backlog = app.rect(targets.backlog)
  const card = app.rect(targets.planCard)
  const onPage = frame >= OPEN
  const epic = onPage ? around([app.rect(targets.epicName), app.rect(targets.epicCount)]) : null
  const checklistAt = onPage ? app.rect(targets.checklist(FIRST)) : null
  // Its items are short: the callout points at their left part, and stands in the free space beside them.
  const checklist = checklistAt && leftOf(checklistAt, ROW_LEFT * camera.scale)
  const model = onPage ? app.rect(targets.model(SECOND[0])) : null
  const blockers = onPage ? app.rect(targets.blockers(SECOND[1])) : null
  return (
    <SceneShell
      scrim="bottom"
      scrimUntil={OPEN}
      caption={
        <>
          <Caption index={0} until={SUBMIT} />
          <Caption index={1} from={LANE} until={OPEN} />
        </>
      }
    >
      <AppFrame
        id="app"
        {...DESKTOP}
        world={world}
        handlers={handlers}
        route={`/b/${BOARD}`}
        actor={PERSON}
        camera={camera}
        tilt={{ x: 8 * tilt, y: -18 * tilt }}
      />
      {backlog && !onPage && (
        <Callout
          text="nothing on the board changes yet"
          rect={topOf(backlog, 200)}
          side="right"
          from={LANE + 12}
          until={OPEN}
        />
      )}
      {card && !onPage && <Cursor path={[{ at: OPEN, to: card, click: true }]} until={OPEN + 1} sound={false} />}
      {epic && <Callout text="epics" rect={epic} side="right" from={FIRST_PAIR + STAGGER} until={SECOND_PAIR} />}
      {checklist && (
        <Callout text="tickets with checklists" rect={checklist} side="right" from={FIRST_PAIR} until={SECOND_PAIR} />
      )}
      {model && <Callout text="model and effort for each" rect={model} side="right" from={SECOND_PAIR} />}
      {blockers && <Callout text="what waits for what" rect={blockers} side="right" from={SECOND_PAIR + STAGGER} />}
    </SceneShell>
  )
}
