import { useCut, useFrame } from '../stage/clock'
import { color, font, glass, hairline, motion, radius, shadow, space, type } from '../stage/tokens'
import { Flash } from './Flash'
import { centerOf, grow, placeBox, safeRect, type Point, type Rect } from './geometry'
import { presence, shake, slamMotion } from './presence'
import { SoundAt, type SoundProp } from './SoundAt'
import type { TypeSize } from './text'
import { useTheme } from './theme'

type Props = SoundProp & {
  /** One or two words, shown in capitals. */
  text: string
  /** The frame it lands, so that it can be put on a beat: it starts `motion.land` frames earlier. */
  at?: number
  until?: number
  /** What it lands on; the middle of the safe area by default. */
  center?: Point | Rect
  tone?: 'success' | 'failure' | 'neutral'
  size?: TypeSize
  /** A shake and a flash, for the film's biggest hits. */
  impact?: boolean
}

/** A big, slightly rotated badge that lands like a rubber stamp. */
export function Stamp(props: Props) {
  const { text, at = 0, until, center, tone = 'success', size = 112, impact = false, sound = 'slam' } = props
  const frame = useFrame()
  const theme = useTheme()
  // Its corners reach out of its box when it is rotated, and it lands from a larger size.
  const bounds = grow(safeRect(useCut()), -space(6))
  const { visible, age, out } = presence(frame, at - motion.land, until)
  const { opacity, scale, filter } = slamMotion(age, out, 1.3)
  const { x, y } = impact ? shake(frame, { from: at }) : { x: 0, y: 0 }
  return (
    <>
      <SoundAt frame={at} sound={sound} />
      {visible && (
        <div
          data-kit="stamp"
          style={{
            ...placeBox(centerOf(center ?? bounds), bounds),
            ...type[size],
            ...glass[theme],
            padding: `${space(2)}px ${space(5)}px`,
            border: hairline[theme],
            borderRadius: radius.lg,
            boxShadow: shadow.float[theme],
            fontFamily: font.sans,
            fontWeight: font.weight.display,
            color: color[tone === 'neutral' ? 'text' : tone][theme],
            textTransform: 'uppercase',
            whiteSpace: 'nowrap',
            opacity,
            filter,
            transform: `translate(${x}px, ${y}px) rotate(-6deg) scale(${scale})`,
          }}
        >
          {text}
        </div>
      )}
      {impact && <Flash at={at} />}
    </>
  )
}
