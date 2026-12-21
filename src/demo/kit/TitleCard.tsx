import { useCut, useFrame } from '../stage/clock'
import { color, font, motion, type } from '../stage/tokens'
import { Flash } from './Flash'
import { centerOf, placeBox, titleRect } from './geometry'
import { presence, shake, slamMotion } from './presence'
import { SoundAt, type SoundProp } from './SoundAt'
import { fitSize, type TypeSize } from './text'
import { useTheme } from './theme'
import { Words } from './Words'

type Props = SoundProp & {
  /** One to three words; `*word*` is in the accent gradient. */
  text: string
  /** The frame it lands, so that it can be put on a beat: it starts `motion.land` frames earlier. */
  at?: number
  until?: number
  size?: TypeSize
  /** A shake and a flash, for the film's biggest hits. */
  impact?: boolean
}

const START_SCALE = 1.15

/** One to three words across the whole stage. */
export function TitleCard({ text, at = 0, until, size, impact = false, sound = 'slam' }: Props) {
  const frame = useFrame()
  const cut = useCut()
  const theme = useTheme()
  const { visible, age, out } = presence(frame, at - motion.land, until)
  // Inside the safe area from its first, largest frame on.
  const bounds = titleRect(cut)
  const width = Math.floor(bounds.width / START_SCALE)
  const { opacity, scale, filter } = slamMotion(age, out, START_SCALE)
  const { x, y } = impact ? shake(frame, { from: at }) : { x: 0, y: 0 }
  return (
    <>
      <SoundAt frame={at} sound={sound} />
      {visible && (
        <div
          data-kit="title-card"
          style={{
            ...placeBox(centerOf(bounds), bounds),
            maxWidth: width,
            ...type[size ?? fitSize(text, width, cut.width > cut.height ? 1 : 3)],
            fontFamily: font.sans,
            fontWeight: font.weight.display,
            color: color.text[theme],
            textAlign: 'center',
            textWrap: 'balance',
            opacity,
            filter,
            transform: scale === 1 && !x && !y ? undefined : `translate(${x}px, ${y}px) scale(${scale})`,
          }}
        >
          <Words text={text} />
        </div>
      )}
      {impact && <Flash at={at} />}
    </>
  )
}
