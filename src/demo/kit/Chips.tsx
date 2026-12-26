import { useCut, useFrame } from '../stage/clock'
import { font, motion, space, type } from '../stage/tokens'
import { centerOf, grow, placeBox, safeRect, type Point, type Rect } from './geometry'
import { glassPanel } from './panel'
import { panelMotion, presence } from './presence'
import { SoundAt, type SoundProp } from './SoundAt'
import { useTheme } from './theme'

type Props = SoundProp & {
  items: string[]
  /** The middle of the row; the middle of the safe area by default. */
  center?: Point | Rect
  from?: number
  until?: number
  /** Frames between one chip and the next. */
  stagger?: number
}

/** A row of labels that pop in one by one. It wraps when the safe area is too narrow. */
export function Chips({ items, center, from = 0, until, stagger = motion.stagger, sound = 'pop' }: Props) {
  const cut = useCut()
  const theme = useTheme()
  const { visible, age, out } = presence(useFrame(), from, until)
  const bounds = grow(safeRect(cut), -space(1))
  return (
    <>
      {items.map((item, i) => (
        <SoundAt key={item} frame={from + i * stagger + motion.land} sound={sound} />
      ))}
      {visible && (
        <div
          data-kit="chips"
          style={{
            ...placeBox(centerOf(center ?? bounds), bounds),
            ...type[cut.width > cut.height ? 28 : 36],
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'center',
            gap: space(2),
            fontFamily: font.sans,
            fontWeight: font.weight.label,
          }}
        >
          {items.map((item, i) => (
            <div
              key={item}
              style={{
                ...glassPanel(theme),
                padding: `${space(1.5)}px ${space(3)}px`,
                whiteSpace: 'nowrap',
                ...panelMotion(age - i * stagger, out),
              }}
            >
              {item}
            </div>
          ))}
        </div>
      )}
    </>
  )
}
