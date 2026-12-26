import { color } from '../stage/tokens'
import { useTheme } from './theme'

/** The product's mark, as in public/favicon.svg. */
export function Mark({ size }: { size: number }) {
  return (
    <svg viewBox="2 3 20 18" width={size} height={size * 0.9} fill={color.text[useTheme()]} style={{ flexShrink: 0 }}>
      <rect x="2" y="3" width="5.5" height="18" rx="1.75" />
      <rect x="9.25" y="3" width="5.5" height="12" rx="1.75" opacity=".6" />
      <rect x="16.5" y="3" width="5.5" height="7" rx="1.75" opacity=".3" />
    </svg>
  )
}
