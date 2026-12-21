import { useCut, useFrame } from '../stage/clock'
import { accentGradient, color, font, motion, space, type } from '../stage/tokens'
import { centerOf, placeBox, titleRect, type Point, type Rect } from './geometry'
import { Mark } from './Mark'
import { presence, slamMotion } from './presence'
import { SoundAt, type SoundProp } from './SoundAt'
import type { TypeSize } from './text'
import { useTheme } from './theme'

type Props = SoundProp & {
  /** The frame it lands, so that it can be put on a beat: it starts `motion.land` frames earlier. */
  at?: number
  until?: number
  /** Its middle; the middle of the safe area by default. */
  center?: Point | Rect
  size?: TypeSize
}

/** The mark and the wordmark, side by side in a wide cut and one above the other in a tall one. */
export function Logo({ at = 0, until, center, size, sound = 'hit' }: Props) {
  const cut = useCut()
  const theme = useTheme()
  const { visible, age, out } = presence(useFrame(), at - motion.land, until)
  const isWide = cut.width > cut.height
  const textSize = size ?? (isWide ? 160 : 112)
  const bounds = titleRect(cut)
  const { opacity, scale, filter } = slamMotion(age, out, 1.15)
  return (
    <>
      <SoundAt frame={at} sound={sound} />
      {visible && (
        <div
          data-kit="logo"
          style={{
            ...placeBox(centerOf(center ?? bounds), bounds),
            ...type[textSize],
            display: 'flex',
            flexDirection: isWide ? 'row' : 'column',
            alignItems: 'center',
            gap: space(isWide ? 5 : 4),
            fontFamily: font.sans,
            fontWeight: font.weight.display,
            color: color.text[theme],
            opacity,
            filter,
            transform: scale === 1 ? undefined : `scale(${scale})`,
          }}
        >
          <div
            style={{
              position: 'absolute',
              inset: `${space(-2)}px ${space(4)}px`,
              borderRadius: '50%',
              background: accentGradient,
              filter: `blur(${space(10)}px)`,
              opacity: theme === 'dark' ? 0.4 : 0.25,
            }}
          />
          <div style={{ position: 'relative', display: 'flex' }}>
            <Mark size={isWide ? textSize * 0.8 : textSize * 1.5} />
          </div>
          <div style={{ position: 'relative' }}>ultrakanban</div>
        </div>
      )}
    </>
  )
}
