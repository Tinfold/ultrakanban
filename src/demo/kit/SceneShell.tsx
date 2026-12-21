import type { ReactNode } from 'react'
import { useCut, useFrame } from '../stage/clock'
import { interpolate } from '../stage/motion'
import { color, font, glow, motion, space, stroke, type Theme } from '../stage/tokens'
import { titleRect } from './geometry'
import { ThemeContext } from './theme'

type Props = {
  theme?: Theme
  /** When the content settles: the cut. */
  from?: number
  /** Stands over the content and doesn't take part in its entrance. */
  caption?: ReactNode
  /**
   * Fades the content into the background behind the captions at the bottom or the top, so that they stand on a calm
   * ground over the app, as the kit's rule of air asks. It stays all through the scene.
   */
  scrim?: 'bottom' | 'top'
  /** The frame the scrim has gone by, for the part of a scene without captions; it fades out over `motion.glide`. */
  scrimUntil?: number
  children?: ReactNode
}

/** The background every scene stands on, with its entrance. It has no exit: scenes are joined with hard cuts. */
export function SceneShell({ theme = 'dark', from = 0, caption, scrim, scrimUntil = Infinity, children }: Props) {
  const cut = useCut()
  const frame = useFrame()
  const { frames } = motion.enter
  const scale = interpolate(frame - from, [0, frames], [motion.enter.scale, 1], motion.enter)
  const scrimOpacity =
    scrimUntil === Infinity
      ? 1
      : interpolate(frame, [scrimUntil - motion.glide.frames, scrimUntil], [1, 0], motion.glide)
  const line = `${color.grid[theme]} ${stroke.hair}px, transparent ${stroke.hair}px`
  return (
    <ThemeContext value={theme}>
      <div
        data-kit="scene-shell"
        style={{
          position: 'absolute',
          inset: 0,
          overflow: 'hidden',
          background: color.background[theme],
          color: color.text[theme],
          fontFamily: font.sans,
        }}
      >
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: `radial-gradient(ellipse 70% 60% at 22% 12%, ${glow.violet[theme]}, transparent), radial-gradient(ellipse 60% 55% at 84% 92%, ${glow.pink[theme]}, transparent)`,
          }}
        />
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: `linear-gradient(${line}) 0 0 / 100% ${space(15)}px, linear-gradient(90deg, ${line}) 0 0 / ${space(15)}px 100%`,
          }}
        />
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: `radial-gradient(ellipse at center, transparent 55%, ${color.vignette[theme]} 115%)`,
          }}
        />
        <div style={{ position: 'absolute', inset: 0, transform: scale === 1 ? undefined : `scale(${scale})` }}>
          {children}
        </div>
        {scrim && scrimOpacity > 0 && <Scrim side={scrim} theme={theme} cut={cut} opacity={scrimOpacity} />}
        {caption}
      </div>
    </ThemeContext>
  )
}

/** The height a caption takes at most: two lines of the later captions' 48 px, or one of the first's 72 px. */
const CAPTION_BAND = space(14)
/** How far the scrim fades from clear to solid. */
const SCRIM_FADE = space(20)

/** Solid from the stage's edge to the caption band and its air, then clear over `SCRIM_FADE`. */
type ScrimProps = { side: 'bottom' | 'top'; theme: Theme; cut: ReturnType<typeof useCut>; opacity: number }

function Scrim({ side, theme, cut, opacity }: ScrimProps) {
  const bounds = titleRect(cut)
  // From the stage's edge to the caption's: the bottom or the top of the title area.
  const margin = side === 'bottom' ? cut.height - bounds.y - bounds.height : bounds.y
  const reach = margin + CAPTION_BAND + space(6)
  const solid = color.background[theme]
  return (
    <div
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        [side]: 0,
        height: reach + SCRIM_FADE,
        opacity,
        background: `linear-gradient(to ${side === 'bottom' ? 'top' : 'bottom'}, ${solid} ${reach}px, transparent)`,
      }}
    />
  )
}
