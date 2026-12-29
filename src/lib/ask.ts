import { type Column, TODO_COLUMN } from '@shared/domain'

const TITLE_LENGTH = 100

/** An ask's ticket title: the question's first line, cut at a word to about `TITLE_LENGTH` characters. */
export function askTitle(question: string) {
  const line = question.trim().split('\n')[0].trim()
  if (line.length <= TITLE_LENGTH) return line
  const cut = line.slice(0, TITLE_LENGTH + 1)
  const space = cut.lastIndexOf(' ')
  // A word too long to drop (a URL, a path) is cut through, without splitting a surrogate pair.
  const short =
    space > TITLE_LENGTH / 2 ? cut.slice(0, space) : cut.slice(0, TITLE_LENGTH).replace(/[\uD800-\uDBFF]$/, '')
  return `${short.trimEnd()}…`
}

/** Where an ask's ticket goes: the column the agent claims from, else the board's first. */
export const askColumn = <T extends Pick<Column, 'name'>>(columns: readonly T[]) =>
  columns.find((column) => column.name.toLowerCase() === TODO_COLUMN) ?? columns[0]
