import { BEAT_FRAMES } from '../config'
import { useFrame } from '../stage/clock'
import { color, font, motion, radius, space, type } from '../stage/tokens'
import { insetStyle, type Rect } from './geometry'
import { glassPanel } from './panel'
import { focusAt, panelMotion, presence } from './presence'
import { SoundAt, type SoundProp } from './SoundAt'
import type { TypeSize } from './text'
import { useTheme } from './theme'

/** A command that is typed, or a line of output that is printed. `at` is a frame of the scene. */
export type TerminalLine =
  { at: number; type: string } | { at: number; print: string; tone?: 'success' | 'failure' | 'muted' }

type Props = SoundProp & {
  rect: Rect
  /** In the order they come. */
  lines: TerminalLine[]
  title?: string
  from?: number
  until?: number
  size?: TypeSize
}

/** A terminal that types commands and prints output. When it is full it scrolls. */
export function Terminal({ rect, lines, title, from = 0, until, size = 28, sound = 'type' }: Props) {
  const frame = useFrame()
  const theme = useTheme()
  const { visible, age, out } = presence(frame, from, until)
  const shown = lines.filter(({ at }) => at <= frame)
  return (
    <>
      {lines.flatMap((line, i) =>
        'type' in line ? typeSounds(line).map((at) => <SoundAt key={`${i}-${at}`} frame={at} sound={sound} />) : [],
      )}
      {visible && (
        <div
          data-kit="terminal"
          style={{
            ...insetStyle(rect),
            ...glassPanel(theme),
            borderRadius: radius.lg,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            ...panelMotion(age, out, { rise: space(4) }),
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: space(1), padding: space(3), paddingBottom: 0 }}>
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                style={{ width: space(1.5), height: space(1.5), borderRadius: '50%', background: color.track[theme] }}
              />
            ))}
            {title && (
              <div
                style={{
                  ...type[22],
                  marginLeft: space(1),
                  fontFamily: font.sans,
                  fontWeight: font.weight.label,
                  color: color.muted[theme],
                }}
              >
                {title}
              </div>
            )}
          </div>
          {/* Reversed, so that what doesn't fit goes out at the top. */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column-reverse',
              flex: 1,
              minHeight: 0,
              overflow: 'hidden',
              margin: space(3),
              marginTop: space(2),
            }}
          >
            <div
              style={{
                ...type[size],
                flexShrink: 0,
                minHeight: '100%',
                fontFamily: font.mono,
                fontWeight: font.weight.label,
                whiteSpace: 'pre-wrap',
                overflowWrap: 'anywhere',
              }}
            >
              {shown.map((line, i) =>
                'type' in line ? (
                  <Command key={i} text={line.type} age={frame - line.at} active={i === shown.length - 1} />
                ) : (
                  <div
                    key={i}
                    style={{
                      color: color[line.tone ?? 'text'][theme],
                      opacity: focusAt(frame - line.at + 1),
                    }}
                  >
                    {line.print}
                  </div>
                ),
              )}
            </div>
          </div>
        </div>
      )}
    </>
  )
}

const typeSounds = ({ at, type: text }: { at: number; type: string }) =>
  Array.from(
    { length: Math.ceil(text.length / motion.type.soundEvery) },
    (_, i) => at + i * motion.type.soundEvery * motion.type.frames,
  )

function Command({ text, age, active }: { text: string; age: number; active: boolean }) {
  const theme = useTheme()
  const typed = Math.min(text.length, Math.floor(age / motion.type.frames) + 1)
  const rested = age - text.length * motion.type.frames
  // The caret is the place of the next character. It blinks on the beat once the command is there.
  const caret = active && (rested < 0 || Math.floor(rested / BEAT_FRAMES) % 2 === 0)
  return (
    <div>
      <span style={{ color: color.muted[theme] }}>$ </span>
      {text.slice(0, typed)}
      <span style={{ color: 'transparent', background: caret ? color.muted[theme] : undefined }}>
        {text[typed] ?? '\u00a0'}
      </span>
      {/* Laid out from the start, so that no word jumps to the next line while it is typed. */}
      <span style={{ visibility: 'hidden' }}>{text.slice(typed + 1)}</span>
    </div>
  )
}
