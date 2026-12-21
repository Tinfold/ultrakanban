import { useId } from 'react'
import { useCut, useFrame } from '../stage/clock'
import { interpolate } from '../stage/motion'
import { accent, accentEnd, color, cursorSize, motion, space, stroke } from '../stage/tokens'
import { cursorAt, cursorBlur, cursorStart, pressScale, type CursorStop } from './cursorPath'
import { centerOf } from './geometry'
import { presence, focusAt } from './presence'
import { SoundAt, type SoundProp } from './SoundAt'

type Props = SoundProp & { path: CursorStop[]; until?: number }

/** A pointer that travels from place to place and clicks on the frame it arrives. */
export function Cursor({ path, until, sound = 'click' }: Props) {
  const frame = useFrame()
  const { width, height } = useCut()
  const id = useId()
  const clicks = path.filter(({ click }) => click)
  const { visible, age, out } = presence(frame, cursorStart(path), until)
  const tip = cursorAt(path, frame, width)
  const { blur, angle } = cursorBlur(path, frame, width)
  const lastClick = clicks.findLast(({ at }) => at <= frame)
  const size = (cursorSize / 24) * (lastClick ? pressScale(frame - lastClick.at) : 1)
  return (
    <>
      {clicks.map(({ at }) => (
        <SoundAt key={at} frame={at} sound={sound} />
      ))}
      {visible && (
        <svg
          data-kit="cursor"
          width={width}
          height={height}
          style={{ position: 'absolute', inset: 0, opacity: focusAt(age) * (1 - out) }}
        >
          <defs>
            <linearGradient id={`${id}-accent`}>
              <stop offset="0" stopColor={accent} />
              <stop offset="1" stopColor={accentEnd} />
            </linearGradient>
            <filter id={`${id}-blur`} filterUnits="userSpaceOnUse" x={-100} y={-100} width={200} height={200}>
              <feGaussianBlur stdDeviation={`${blur} 0`} />
            </filter>
          </defs>
          {clicks.map(({ at, to }) => {
            const part = interpolate(frame, [at, at + motion.ripple.frames], [0, 1], motion.ripple)
            if (frame < at || part >= 1) return null
            const { x, y } = centerOf(to)
            return (
              <circle
                key={at}
                cx={x}
                cy={y}
                r={space(1) + part * space(6)}
                fill="none"
                stroke={`url(#${id}-accent)`}
                strokeWidth={stroke.ring}
                opacity={1 - part}
              />
            )
          })}
          <g transform={`translate(${tip.x} ${tip.y}) rotate(${angle})`}>
            <g filter={blur > 0 ? `url(#${id}-blur)` : undefined}>
              {/* Drawn on a 24 px grid with its tip at the origin. */}
              <path
                transform={`rotate(${-angle}) scale(${size})`}
                d="M0 0 V20.2 L4.7 15.9 L7.9 23.2 L11.2 21.8 L8.1 14.6 H14.4 Z"
                fill={color.text.light}
                stroke={color.text.dark}
                strokeWidth={1.5}
                strokeLinejoin="round"
              />
            </g>
          </g>
        </svg>
      )}
    </>
  )
}
