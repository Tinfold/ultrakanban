import type { CSSProperties } from 'react'
import { accent, accentEnd } from '../stage/tokens'
import { parseWords } from './text'

/** The accent gradient at a point from 0 to 1, so that it runs on through all the words of a phrase. */
const accentAt = (part: number) => `color-mix(in oklab, ${accentEnd} ${part * 100}%, ${accent})`

/** Text with its `*accent*` words in the gradient. `wordStyle` moves each word on its own. */
export function Words({ text, wordStyle }: { text: string; wordStyle?: (index: number) => CSSProperties }) {
  return parseWords(text).map((word, i) => (
    <span key={i}>
      {i > 0 && ' '}
      <span style={{ display: 'inline-block', whiteSpace: 'nowrap', ...wordStyle?.(i) }}>
        {word.map(({ text: piece, accent: range }, j) => (
          <span key={j} style={range && accentStyle(range)}>
            {piece}
          </span>
        ))}
      </span>
    </span>
  ))
}

const accentStyle = ([start, end]: [number, number]): CSSProperties => ({
  // The background is cut to the letters, and they reach out of the line's box: the padding makes room for them.
  padding: '0.1em 0.04em 0.2em',
  margin: '-0.1em -0.04em -0.2em',
  background: `linear-gradient(90deg, ${accentAt(start)}, ${accentAt(end)})`,
  backgroundClip: 'text',
  color: 'transparent',
})
