import { type } from '../stage/tokens'

export type TypeSize = keyof typeof type
/** A piece of a word. `accent` is where it starts and ends within the accent words it is part of, from 0 to 1. */
type Piece = { text: string; accent?: [number, number] }

/**
 * Splits a caption into words, each of one or more pieces: in `*goal*.` the word is in the accent and its stop isn't.
 * A no-break space (`\u00a0`) doesn't split: the words on both sides of it stay on one line.
 */
export function parseWords(text: string): Piece[][] {
  const words: Piece[][] = []
  let inWord = false
  text.split('*').forEach((part, i) => {
    const isAccent = i % 2 === 1
    let at = 0
    for (const token of part.split(/([^\S\u00a0]+)/)) {
      const end = at + token.length
      if (token.trim()) {
        const piece: Piece = isAccent ? { text: token, accent: [at / part.length, end / part.length] } : { text: token }
        if (inWord) words[words.length - 1].push(piece)
        else words.push([piece])
        inWord = true
      } else if (token) {
        inWord = false
      }
      at = end
    }
  })
  return words
}

export const plainText = (text: string) => text.replaceAll('*', '')

/** The width of display type, on the wide side: for choosing a size or a side, not for laying text out. */
export const estimateWidth = (text: string, fontSize: number) =>
  [...text].reduce(
    (sum, char) => sum + (/[ .,:;'!|ijlI]/.test(char) ? 0.32 : /[A-Z0-9mw@%]/.test(char) ? 0.7 : 0.58),
    0,
  ) * fontSize

/** The largest of the display sizes at which no word is wider than `width` and the text takes at most `lines` lines. */
export function fitSize(text: string, width: number, lines = 1): TypeSize {
  const words = plainText(text).split(/\s+/)
  const fits = (size: number) => {
    let used = 1
    let line = ''
    for (const word of words) {
      if (estimateWidth(word, size) > width) return false
      const longer = line ? `${line} ${word}` : word
      if (estimateWidth(longer, size) > width) {
        used++
        line = word
      } else {
        line = longer
      }
    }
    return used <= lines
  }
  return ([160, 112, 72, 48] as const).find(fits) ?? 36
}
