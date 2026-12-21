import type { ReactNode } from 'react'
import {
  Callout,
  Caption,
  Chips,
  Counter,
  Cursor,
  Flash,
  Logo,
  PhoneNotification,
  Ring,
  safeRect,
  SceneShell,
  Sheen,
  Spotlight,
  Stamp,
  Terminal,
  TitleCard,
  useTheme,
  type Rect,
} from '../../kit'
import { useSound } from '../../audio/cues'
import { useCut, useFrame } from '../../stage/clock'
import { bars, beats, interpolate } from '../../stage/motion'
import {
  accentGradient,
  color,
  font,
  hairline,
  motion,
  radius,
  space,
  stroke,
  type,
  type Theme,
} from '../../stage/tokens'
import { STORYBOARD } from '../../storyboard'

/*
 * The film's style sheet: every component of the kit in turn against dummy rectangles, first dark, then light. Open it
 * with ?scene=_kit&guides=1.
 */

/** A page of the style sheet: `from` is its first frame, `area` the safe area. */
type PageProps = { from: number; area: Rect; wide: boolean }

const longest = STORYBOARD.flatMap(({ long }) => long.captions).reduce((a, b) => (b.length > a.length ? b : a))

type PageComponent = (props: PageProps) => ReactNode

/** Captions go in the shell's own slot. */
const CAPTION_PAGES: PageComponent[] = [CaptionPage, LongCaptionPage]
const PAGES: PageComponent[] = [
  ...CAPTION_PAGES,
  TitlePage,
  CalloutPage,
  SpotlightPage,
  CursorPage,
  StampPage,
  NumbersPage,
  TerminalPage,
  PhonePage,
  LogoPage,
]
const PAGE_FRAMES = bars(2)
const THEMES: Theme[] = ['dark', 'light']

export const seconds = (PAGES.length * THEMES.length * PAGE_FRAMES) / 30

export default function KitScene() {
  const page = Math.min(Math.floor(useFrame() / PAGE_FRAMES), PAGES.length * THEMES.length - 1)
  const Page = PAGES[page % PAGES.length]
  const cut = useCut()
  const from = page * PAGE_FRAMES
  const content = <Page from={from} area={safeRect(cut)} wide={cut.width > cut.height} />
  const isCaption = CAPTION_PAGES.includes(Page)
  return (
    <>
      <SceneShell key={page} theme={THEMES[Math.floor(page / PAGES.length)]} from={from} caption={isCaption && content}>
        {!isCaption && content}
      </SceneShell>
      <PageProgress from={from} />
    </>
  )
}

/**
 * How far the page has come, as a hairline along the bottom edge. A page rests once its components have arrived, and
 * the film never stands still (`demo:check` fails a scene that does), so the style sheet keeps one thing moving.
 */
function PageProgress({ from }: { from: number }) {
  const progress = interpolate(useFrame(), [from, from + PAGE_FRAMES], [0, 1])
  return (
    <div
      style={{
        position: 'absolute',
        left: 0,
        bottom: 0,
        width: `${progress * 100}%`,
        height: stroke.hair * 2,
        background: accentGradient,
        opacity: 0.6,
      }}
    />
  )
}

function CaptionPage({ from }: PageProps) {
  return (
    <>
      <Caption text="Agents *claim* tickets." position="top" from={from} until={from + PAGE_FRAMES} />
      <Caption text="Pick it yourself, or let *Jev* route it." index={1} from={from + beats(2)} />
    </>
  )
}

function LongCaptionPage({ from }: PageProps) {
  return (
    <>
      <Caption text={longest} position="top" from={from} />
      <Caption text="The kanban board your AI agents *work from*." from={from + beats(1)} until={from + beats(7)} />
    </>
  )
}

function TitlePage({ from }: PageProps) {
  return <TitleCard text="Plan. Ship. *Merge.*" at={from + beats(1)} until={from + beats(7)} impact />
}

/** A rectangle at each edge of the safe area and one that reaches out of it. */
function CalloutPage({ from, area, wide }: PageProps) {
  const size = { width: space(wide ? 36 : 28), height: space(14) }
  const right = area.x + area.width - size.width
  const bottom = area.y + area.height - size.height
  const rects: [Rect, string][] = [
    [{ ...size, x: area.x, y: area.y }, 'claimed by claude/opus'],
    [{ ...size, x: right, y: area.y + space(26) }, 'what it is doing now'],
    [{ x: area.x, y: area.y + space(wide ? 60 : 62), width: area.width, height: space(10) }, 'many agents, one board'],
    [{ ...size, x: right + space(12), y: bottom + space(4) }, 'done once merged'],
  ]
  return rects.map(([rect, text], i) => (
    <div key={text}>
      <Dummy rect={rect} />
      <Callout rect={rect} text={text} from={from + beats(i)} until={from + beats(7)} />
    </div>
  ))
}

function SpotlightPage({ from, area, wide }: PageProps) {
  const [a, b, c] = cards(area, wide)
  return (
    <>
      {[a, b, c].map((rect, i) => (
        <Dummy key={i} rect={rect} />
      ))}
      <Spotlight rect={a} moves={[{ at: from + beats(4), to: b }]} from={from + beats(1)} until={from + beats(7)} />
      <Ring rect={b} from={from + beats(4)} until={from + beats(7)} />
    </>
  )
}

function CursorPage({ from, area, wide }: PageProps) {
  const [a, b, c] = cards(area, wide)
  return (
    <>
      {[a, b, c].map((rect, i) => (
        <Dummy key={i} rect={rect} />
      ))}
      <Sheen rect={a} from={from + beats(2)} />
      <Sheen rect={c} from={from + beats(5)} />
      <Cursor
        path={[
          { at: from + beats(2), to: a, click: true },
          { at: from + beats(5), to: c, click: true },
        ]}
        until={from + beats(7)}
      />
    </>
  )
}

function StampPage({ from, area, wide }: PageProps) {
  const [a, b, c] = cards(area, wide)
  return (
    <>
      {[a, b, c].map((rect, i) => (
        <Dummy key={i} rect={rect} />
      ))}
      <Stamp text="Merged" center={a} at={from + beats(1)} until={from + beats(7)} impact />
      <Stamp text="Failed" center={c} at={from + beats(3)} tone="failure" size={72} />
      <Flash at={from + beats(6)} />
    </>
  )
}

function NumbersPage({ from, area }: PageProps) {
  const theme = useTheme()
  useSound(from + beats(3) + motion.land, 'pop')
  const middle = area.y + area.height / 2
  return (
    <>
      <div
        style={{
          position: 'absolute',
          left: area.x,
          width: area.width,
          bottom: `calc(100% - ${middle}px)`,
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'baseline',
          gap: space(3),
        }}
      >
        {/* At most three sounds a second: the counter and the chips are silent but for the first chip. */}
        <Counter value={1284} from={from + beats(1)} size={160} sound={false} />
        <span style={{ ...type[48], fontWeight: font.weight.label, color: color.muted[theme] }}>merged</span>
      </div>
      <Chips
        items={['Claude Code', 'Codex', 'Gemini CLI', 'Local models']}
        center={{ x: area.x + area.width / 2, y: middle + space(14) }}
        from={from + beats(3)}
        until={from + beats(7)}
        sound={false}
      />
    </>
  )
}

function TerminalPage({ from, area, wide }: PageProps) {
  const width = Math.min(area.width, space(130))
  const height = space(wide ? 70 : 80)
  const rect = { x: area.x + (area.width - width) / 2, y: area.y + (area.height - height) / 2, width, height }
  return (
    <Terminal
      rect={rect}
      title="lumen"
      from={from}
      // Its typing would be more than three sounds a second.
      sound={false}
      lines={[
        { at: from + beats(1), type: 'git clone https://github.com/Tinfold/ultrakanban' },
        { at: from + beats(5), print: "Cloning into 'ultrakanban'...", tone: 'muted' },
        { at: from + beats(5) + 4, print: 'Tests failed: 2 of 184', tone: 'failure' },
        { at: from + beats(5) + 8, print: 'Tests passed: 184', tone: 'success' },
        { at: from + beats(6), type: 'npm start' },
      ]}
    />
  )
}

function PhonePage({ from, area }: PageProps) {
  const width = space(62)
  const rect = { x: area.x + (area.width - width) / 2, y: area.y, width, height: area.height }
  return (
    <>
      <Dummy rect={rect} />
      <PhoneNotification
        rect={rect}
        title="Plan waits for you"
        text="#42 Offline sync queue"
        from={from + beats(1)}
        until={from + beats(7)}
      />
    </>
  )
}

function LogoPage({ from }: PageProps) {
  return <Logo at={from + beats(1)} />
}

/** Three cards: side by side in the wide cut, one above the other in the tall one. */
function cards(area: Rect, wide: boolean): Rect[] {
  const gap = space(6)
  const width = wide ? (area.width - 2 * gap) / 3 : area.width
  const height = wide ? space(50) : (area.height - 2 * gap) / 3
  const top = wide ? area.y + (area.height - height) / 2 : area.y
  return [0, 1, 2].map((i) => ({
    x: area.x + (wide ? i * (width + gap) : 0),
    y: top + (wide ? 0 : i * (height + gap)),
    width,
    height,
  }))
}

function Dummy({ rect }: { rect: Rect }) {
  const theme = useTheme()
  return (
    <div
      style={{
        position: 'absolute',
        left: rect.x,
        top: rect.y,
        width: rect.width,
        height: rect.height,
        borderRadius: radius.sm,
        border: hairline[theme],
        background: color.track[theme],
      }}
    />
  )
}
