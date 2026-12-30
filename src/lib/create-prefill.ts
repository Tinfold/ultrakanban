import type { Ticket } from '@shared/domain'

/** What the create dialog's forms can start filled in with, by the tab's value. A tab without one starts empty. */
export interface CreatePrefill {
  ticket?: { title: string; description: string }
  plan?: { title: string; goal: string }
}

/** A question's answer as a new ticket or plan: the question's title, the answer as it is and where it came from. */
export function questionPrefill(
  mode: keyof CreatePrefill,
  { title, number }: Pick<Ticket, 'title' | 'number'>,
  answer: string,
): CreatePrefill {
  const text = `${answer.trimEnd()}\n\nFrom question #${number}.`
  return mode === 'ticket' ? { ticket: { title, description: text } } : { plan: { title, goal: text } }
}
