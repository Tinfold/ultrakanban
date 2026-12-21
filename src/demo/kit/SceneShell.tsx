import type { ReactNode } from 'react'
import { useFrame } from '../stage/clock'
import { interpolate } from '../stage/motion'
import { color, font, glow, motion, space, stroke, type Theme } from '../stage/tokens'
import { ThemeContext } from './theme'

type Props = {
  theme?: Theme
  /** When the content settles: the cut. */
  from?: number
  /** Stands over the content and doesn't take part in its entrance. */
  caption?: ReactNode
  children?: ReactNode
}

/** The background every scene stands on, with its entrance. It has no exit: scenes are joined with hard cuts. */
export function SceneShell({ theme = 'dark', from = 0, caption, children }: Props) {
  const { frames } = motion.enter
  const scale = interpolate(useFrame() - from, [0, frames], [motion.enter.scale, 1], motion.enter)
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
        {caption}
      </div>
    </ThemeContext>
  )
}
