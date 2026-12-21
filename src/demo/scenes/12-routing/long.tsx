import { useState } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import type { Rect } from '../../frame/camera'
import { around } from '../../frame/camera'
import { DESKTOP } from '../../frame/sizes'
import { useCamera, useSafeArea } from '../../frame/use-camera'
import { APP_LAG, useFrameHandle } from '../../frame/use-frame-handle'
import { Callout, Caption, Cursor, SceneShell, Stamp } from '../../kit'
import { useFrame, useTimeline } from '../../stage/clock'
import { beats } from '../../stage/motion'
import { motion } from '../../stage/tokens'
import { BOARD, PERSON } from '../../story/ids'
import { CAMERA_ROOM, CARDS, openingWorld, savedPercent, targets, TICKET, topOf, useHeldUntil } from './shared'

/*
 * The long cut, 12 seconds, in three apps on the same world, shown one after the other with a cut between them: a
 * ticket's properties, where the cursor opens the model and the effort pickers and the suggestion waits; the board,
 * with its "Route with Jev" settings and then three cards at three settings; the overview's Routing and Savings tabs,
 * with what routing saved. Three frames rather than one that goes from page to page: each has loaded its page before
 * the scene starts, so a cut never shows a page arriving.
 */

// 1. 0–4.5 s, the ticket: the model picker on the beat at 0.5 s, the effort picker at 1 s, the punch-in onto the
// suggestion landing on the bar line at 2 s with its callout.
const MODEL = beats(1)
const MODEL_CLOSE = MODEL + 13
const EFFORT = beats(2)
const EFFORT_CLOSE = EFFORT + 14
const SUGGESTION = beats(4)
const SUGGESTION_IN = SUGGESTION - motion.punchIn.frames
// 2. 4.5–8.5 s, the board: its settings at 4.5 s (the clicks that open them come before, while it isn't shown), the
// pull-back to three cards landing at 6 s, a callout on the beat at 6 s and one at 6.5 s.
const SETTINGS = beats(9)
const CARDS_AT = beats(12)
const CARDS_IN = CARDS_AT - motion.pullBack.frames
const SETTINGS_CLOSE = CARDS_IN - 1
// 3. 8.5–12 s, the overview: Routing, then a cut to Savings at 9.5 s, its table, and the stamp on the bar line at 10 s.
const OVERVIEW = beats(17)
const SAVINGS = beats(19)
const STAMP = beats(20)

/** The captions: the first while the pickers open, the second from the suggestion into the settings. */
const CAPTIONS = [0, beats(5), CARDS_IN + 5] as const

/** How much of each column the shot of the three cards shows, from its top, in the app's px: its first card. */
const CARD_TOP = 190

/** The share of the safe area above the Savings table, for the stamp. */
const STAMP_ROOM = 0.36

/** Which of the three apps is on screen at a frame. */
const shown = (frame: number) => (frame < SETTINGS ? 'ticket' : frame < OVERVIEW ? 'board' : 'overview')

export default function RoutingLong() {
  const frame = useFrame()
  const [world] = useState(openingWorld)
  const [percent] = useState(() => savedPercent(world))
  const safe = useSafeArea()
  const above = { ...safe, height: safe.height - CAMERA_ROOM.long }
  // The lower part of the safe area, for the Savings table; the stamp lands in the middle of the part above it.
  const lower = { ...safe, y: safe.y + safe.height * STAMP_ROOM, height: safe.height * (1 - STAMP_ROOM) }
  const stampAt = { x: safe.x + safe.width / 2, y: safe.y + (safe.height * STAMP_ROOM) / 2 }

  const ticket = useFrameHandle('ticket')
  const board = useFrameHandle('board')
  const overview = useFrameHandle('overview')
  useHeldUntil(ticket, targets.suggestion)
  useHeldUntil(overview, targets.table)

  // Where the cursor's stops are, measured a beat before it goes to them.
  const [pickersAt, setPickersAt] = useState<{ model: Rect; effort: Rect } | null>(null)

  const ticketCamera = useCamera('ticket', [
    // The effort and model rows and the suggestions under them, with room below for the pickers' menus.
    { at: 0, to: [targets.effort, targets.suggestion], area: above, padding: 160, maxScale: 2 },
    { at: SUGGESTION_IN, to: targets.suggestion, area: above, maxScale: 2.8 },
  ])
  const columns = around(
    [CARDS.proration.number, CARDS.syncEngine.number, CARDS.trashTypo.number].map((number) =>
      board.rectInFrame(targets.card(number)),
    ),
  )
  const boardCamera = useCamera('board', [
    { at: 0, to: 'wide' },
    { at: SETTINGS, to: targets.jevSettings, move: 'cut', maxScale: 1.8 },
    { at: CARDS_IN, to: columns ? topOf(columns, CARD_TOP) : 'wide', move: 'pullBack' },
  ])
  const overviewCamera = useCamera('overview', [
    { at: 0, to: 'wide' },
    { at: OVERVIEW, to: targets.table, move: 'cut' },
    // The Savings table, low in the safe area: the stamp lands above it.
    { at: SAVINGS, to: targets.table, move: 'cut', area: lower },
  ])

  useTimeline([
    // 1. The pickers: each opened by a click and closed with Escape, then the suggestion.
    {
      at: 0,
      run: () => {
        const [model, effort] = [ticket.rect(targets.model), ticket.rect(targets.effort)]
        if (model && effort) setPickersAt({ model, effort })
      },
    },
    { at: MODEL - APP_LAG, run: () => ticket.click(targets.model) },
    { at: MODEL_CLOSE, run: () => ticket.press('Escape') },
    { at: EFFORT - APP_LAG, run: () => ticket.click(targets.effort) },
    { at: EFFORT_CLOSE, run: () => ticket.press('Escape') },
    { at: SUGGESTION_IN, run: () => playSound('whoosh') },
    // 2. The board's settings, opened while the ticket is on screen: the menu, its item, the Agent tab, Jev's part.
    { at: SETTINGS - 12, run: () => board.click(targets.boardActions) },
    { at: SETTINGS - 9, run: () => board.click(targets.boardSettings) },
    { at: SETTINGS - 6, run: () => board.click(targets.agentTab) },
    { at: SETTINGS - 3, run: () => board.scrollTo(targets.routeWithJev) },
    { at: SETTINGS, run: () => playSound('hit') },
    { at: SETTINGS_CLOSE - APP_LAG, run: () => board.press('Escape') },
    { at: CARDS_IN, run: () => playSound('whoosh') },
    // 3. The overview: a cut to Routing, then to Savings, opened by its tab and scrolled to its table while the cut
    // hides it, and the stamp.
    { at: OVERVIEW, run: () => playSound('hit') },
    { at: SAVINGS - 3, run: () => overview.click(targets.savingsTab) },
    { at: SAVINGS - 1, run: () => overview.scrollTo(targets.table) },
    { at: SAVINGS, run: () => playSound('hit') },
  ])

  const which = shown(frame)
  const suggestion = which === 'ticket' ? ticket.rect(targets.suggestion) : null
  const model = which === 'board' ? board.rect(targets.card(CARDS.proration.number)) : null
  const badge = which === 'board' ? board.rect(targets.badge(CARDS.trashTypo.number, CARDS.trashTypo.jev)) : null
  const frameProps = { ...DESKTOP, world, actor: PERSON }
  return (
    <SceneShell
      scrim="bottom"
      scrimUntil={SETTINGS + beats(3)}
      caption={
        <>
          <Caption index={0} from={CAPTIONS[0]} until={CAPTIONS[1]} />
          <Caption index={1} from={CAPTIONS[1]} until={CAPTIONS[2]} />
        </>
      }
    >
      <div style={{ position: 'absolute', inset: 0, opacity: which === 'ticket' ? 1 : 0 }}>
        <AppFrame id="ticket" {...frameProps} route={`/b/${BOARD}?ticket=${TICKET.id}`} camera={ticketCamera} />
      </div>
      <div style={{ position: 'absolute', inset: 0, opacity: which === 'board' ? 1 : 0 }}>
        <AppFrame id="board" {...frameProps} route={`/b/${BOARD}`} camera={boardCamera} scrollTo={targets.review} />
      </div>
      <div style={{ position: 'absolute', inset: 0, opacity: which === 'overview' ? 1 : 0 }}>
        <AppFrame id="overview" {...frameProps} route="/overview/routing" camera={overviewCamera} />
      </div>
      {pickersAt && (
        <Cursor
          path={[
            { at: MODEL, to: pickersAt.model, click: true },
            { at: EFFORT, to: pickersAt.effort, click: true },
          ]}
          until={SUGGESTION_IN}
        />
      )}
      {suggestion && (
        <Callout
          text="cheapest setting that finished similar tickets"
          rect={suggestion}
          side="right"
          from={SUGGESTION - 9}
          until={SETTINGS}
        />
      )}
      {model && (
        <Callout text="Jev reads the ticket and picks" rect={model} side="top" from={CARDS_AT - 9} until={OVERVIEW} />
      )}
      {badge && <Callout text="with its confidence" rect={badge} side="bottom" from={CARDS_AT + 6} until={OVERVIEW} />}
      <Stamp text={`Saved ${percent}`} at={STAMP} center={stampAt} />
    </SceneShell>
  )
}
