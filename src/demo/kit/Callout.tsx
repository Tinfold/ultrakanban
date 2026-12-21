import { useCut, useFrame } from '../stage/clock'
import { interpolate } from '../stage/motion'
import { color, font, motion, space, stroke, type } from '../stage/tokens'
import { grow, placeBox, placeCallout, safeRect, type Rect, type Side } from './geometry'
import { glassPanel } from './panel'
import { panelMotion, presence } from './presence'
import { SoundAt, type SoundProp } from './SoundAt'
import { estimateWidth } from './text'
import { useTheme } from './theme'

type Props = SoundProp & {
  text: string
  /** What it points at. */
  rect: Rect
  from?: number
  until?: number
  /** Where the label goes, instead of the first side that has room. */
  side?: Side
}

const LABEL_ALIGN = { right: { x: 0, y: 0.5 }, left: { x: 1, y: 0.5 }, top: { x: 0.5, y: 1 }, bottom: { x: 0.5, y: 0 } }
const ORIGIN = { right: 'left center', left: 'right center', top: 'center bottom', bottom: 'center top' }

/** A short label with a leader line to a rectangle. */
export function Callout({ text, rect, from = 0, until, side: wanted, sound = 'pop' }: Props) {
  const cut = useCut()
  const theme = useTheme()
  const { visible, age, out } = presence(useFrame(), from, until)
  const size = cut.width > cut.height ? 28 : 36
  // Room for the label's overshoot.
  const bounds = grow(safeRect(cut), -space(1))
  const label = { width: estimateWidth(text, size) + space(6), height: space(9) }
  const { side, start, end } = placeCallout(rect, label, bounds, wanted)
  const drawn = interpolate(age, [0, motion.draw.frames], [0, 1], motion.draw)
  const labelAge = age - motion.draw.frames
  return (
    <>
      <SoundAt frame={from + motion.draw.frames + motion.land} sound={sound} />
      {visible && (
        <svg
          width={cut.width}
          height={cut.height}
          stroke={color.text[theme]}
          strokeWidth={stroke.hair}
          style={{ position: 'absolute', inset: 0, opacity: 1 - out }}
        >
          <circle cx={start.x} cy={start.y} r={stroke.ring * drawn} fill={color.text[theme]} stroke="none" />
          <line
            x1={start.x}
            y1={start.y}
            x2={start.x + (end.x - start.x) * drawn}
            y2={start.y + (end.y - start.y) * drawn}
          />
        </svg>
      )}
      {visible && labelAge >= 0 && (
        <div
          data-kit="callout"
          style={{
            ...placeBox(end, bounds, LABEL_ALIGN[side]),
            ...type[size],
            ...glassPanel(theme),
            padding: `${space(1.5)}px ${space(3)}px`,
            fontFamily: font.sans,
            fontWeight: font.weight.label,
            textWrap: 'balance',
            transformOrigin: ORIGIN[side],
            ...panelMotion(labelAge, out, { rise: 0 }),
          }}
        >
          {text}
        </div>
      )}
    </>
  )
}
