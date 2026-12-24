import type { CSSProperties } from 'react'
import { color, glass, hairline, radius, shadow, type Theme } from '../stage/tokens'

/** The surface of every small panel. */
export const glassPanel = (theme: Theme): CSSProperties => ({
  ...glass[theme],
  border: hairline[theme],
  borderRadius: radius.md,
  boxShadow: shadow.float[theme],
  color: color.text[theme],
})
