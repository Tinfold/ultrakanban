import { useFrame } from '../stage/clock'
import { color, font, motion, type } from '../stage/tokens'
import { countAt, countTicks } from './count'
import { blurAt, panelMotion, presence } from './presence'
import { SoundAt, type SoundProp } from './SoundAt'
import type { TypeSize } from './text'
import { useTheme } from './theme'

type Props = SoundProp & {
  value: number
  /** The number it rolls from. */
  start?: number
  from?: number
  until?: number
  /** How long it rolls. */
  frames?: number
  /** Writes the number, with its unit: `(n) => `$${n.toFixed(2)}``. A whole number by default. */
  format?: (value: number) => string
  size?: TypeSize
}

const whole = (value: number) => Math.round(value).toLocaleString('en-US')

/** A number that rolls to its value. It is laid out where it is written, like text, and as wide as its last value. */
export function Counter(props: Props) {
  const { value, start = 0, from = 0, until, frames = motion.count.frames, format = whole } = props
  const { size = 112, sound = 'tick' } = props
  const theme = useTheme()
  const { visible, age, out } = presence(useFrame(), from, until)
  const written = (atAge: number) => format(countAt(atAge, start, value, frames))
  return (
    <>
      {countTicks(written, frames).map((tick) => (
        <SoundAt key={tick} frame={from + tick} sound={sound} />
      ))}
      <span
        data-kit="counter"
        style={{
          ...type[size],
          display: 'inline-grid',
          justifyItems: 'end',
          fontFamily: font.sans,
          fontWeight: font.weight.display,
          fontVariantNumeric: 'tabular-nums',
          whiteSpace: 'nowrap',
          color: color.text[theme],
          ...panelMotion(age, out),
          filter: blurAt(age),
          visibility: visible ? undefined : 'hidden',
        }}
      >
        <span style={{ gridArea: '1 / 1' }}>{written(age)}</span>
        {[start, value].map((end, i) => (
          <span key={i} aria-hidden style={{ gridArea: '1 / 1', visibility: 'hidden' }}>
            {format(end)}
          </span>
        ))}
      </span>
    </>
  )
}
