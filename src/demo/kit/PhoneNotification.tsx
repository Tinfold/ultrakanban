import { useFrame } from '../stage/clock'
import { color, font, motion, radius, space, type } from '../stage/tokens'
import { insetStyle, type Rect } from './geometry'
import { Mark } from './Mark'
import { glassPanel } from './panel'
import { focusAt, popAt, presence } from './presence'
import { SoundAt, type SoundProp } from './SoundAt'
import { useTheme } from './theme'

type Props = SoundProp & {
  /** The phone's screen: it drops in from its top edge. */
  rect: Rect
  app?: string
  title: string
  text: string
  from?: number
  until?: number
}

/** A notification banner on a phone. */
export function PhoneNotification(props: Props) {
  const { rect, app = 'ultrakanban', title, text, from = 0, until, sound = 'notify' } = props
  const theme = useTheme()
  const { visible, age, out } = presence(useFrame(), from, until)
  const left = 1 - popAt(age)
  // It goes back the way it came.
  const away = left + out
  return (
    <>
      <SoundAt frame={from + motion.land} sound={sound} />
      {visible && (
        <div style={{ ...insetStyle(rect), overflow: 'hidden' }}>
          <div
            data-kit="phone-notification"
            style={{
              ...glassPanel(theme),
              position: 'absolute',
              left: space(2),
              right: space(2),
              top: space(2),
              display: 'flex',
              alignItems: 'center',
              gap: space(2),
              padding: space(2),
              fontFamily: font.sans,
              opacity: focusAt(age) * (1 - out),
              transform:
                away === 0
                  ? undefined
                  : `translateY(calc(${-away * 100}% - ${away * space(2)}px)) scale(${1 - away * 0.06})`,
            }}
          >
            <div
              style={{
                display: 'grid',
                placeItems: 'center',
                flexShrink: 0,
                width: space(8),
                height: space(8),
                borderRadius: radius.sm,
                background: color.track[theme],
              }}
            >
              <Mark size={space(5)} />
            </div>
            <div style={{ ...type[28], minWidth: 0, lineHeight: 1.25 }}>
              <div style={{ ...type[22], fontWeight: font.weight.label, color: color.muted[theme] }}>{app}</div>
              <div style={{ fontWeight: font.weight.display }}>{title}</div>
              <div style={{ fontWeight: font.weight.label }}>{text}</div>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
