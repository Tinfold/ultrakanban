import type { DemoWorld } from '../mock/world'
import type { Rect } from './camera'

/**
 * An element of the app: by CSS selector, by its text, by role and accessible name, or a ticket's card by its number;
 * with `text` as well, the element with that text inside the card.
 */
export type Target = string | { text: string } | { role: string; name?: string } | { ticket: number; text?: string }

/** A column of the board, by its name: `column('Review')`. */
export const column = (name: string): Target => `section[aria-label="${name}"]`

export const describeTarget = (target: Target) => (typeof target === 'string' ? `"${target}"` : JSON.stringify(target))

/** The element a target means, or null when the page doesn't have it. Of several, the first one a person could use. */
export function findTarget(doc: Document, target: Target, world: DemoWorld): Element | null {
  const found = candidates(doc, target, world).filter((element) => element.getClientRects().length > 0)
  // An open dialog hides the rest of the page from assistive technology, and covers it.
  return found.find((element) => !element.closest('[aria-hidden="true"], [inert]')) ?? found[0] ?? null
}

function candidates(doc: Document, target: Target, world: DemoWorld): Element[] {
  if (typeof target === 'string') return [...doc.querySelectorAll(target)]
  if ('ticket' in target) {
    const tickets = Object.values(world.boardDetails ?? {}).flatMap((detail) => detail.tickets)
    const cards = tickets
      .filter(({ number }) => number === target.ticket)
      .flatMap(({ id }) => [...doc.querySelectorAll(`[data-ticket-id="${CSS.escape(id)}"]`)])
    if (target.text === undefined) return cards
    const text = normalize(target.text)
    return cards.flatMap((card) => bestMatches(innermostWith(card, text), textOf, text))
  }
  if ('text' in target) {
    const text = normalize(target.text)
    return bestMatches(innermostWith(doc.body, text), textOf, text)
  }
  const ofRole = [...doc.querySelectorAll(ROLES[target.role] ?? `[role="${CSS.escape(target.role)}"]`)]
  return target.name === undefined ? ofRole : bestMatches(ofRole, nameOf, normalize(target.name))
}

const normalize = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase()
const textOf = (element: Element) => normalize(element.textContent)

/** Those whose text is exactly this one, then those that only contain it. */
function bestMatches(elements: Element[], read: (element: Element) => string, text: string): Element[] {
  const matches = elements
    .map((element) => ({ element, text: read(element) }))
    .filter((item) => item.text.includes(text))
  const exact = matches.filter((item) => item.text === text)
  return [...exact, ...matches.filter((item) => item.text !== text)].map(({ element }) => element)
}

/** The smallest elements that contain the text. */
function innermostWith(element: Element, text: string): Element[] {
  if (element.matches('script, style') || !textOf(element).includes(text)) return []
  const inside = [...element.children].flatMap((child) => innermostWith(child, text))
  return inside.length > 0 ? inside : [element]
}

/** The elements that have a role without saying so. Any other role is looked up by its `role` attribute alone. */
const ROLES: Record<string, string> = {
  button: 'button:not([role]), [role="button"]',
  checkbox: 'input[type="checkbox"]:not([role]), [role="checkbox"]',
  heading: 'h1, h2, h3, h4, h5, h6, [role="heading"]',
  link: 'a[href]:not([role]), [role="link"]',
  region: 'section[aria-label], section[aria-labelledby], [role="region"]',
  textbox:
    'input:not([type]), input[type="text"], input[type="search"], textarea, [contenteditable="true"]:not([role]), [role="textbox"]',
}

/** The element's accessible name, in short. */
function nameOf(element: Element): string {
  const labelledBy = element.getAttribute('aria-labelledby')?.split(/\s+/) ?? []
  const labels = labelledBy.flatMap((id) => element.ownerDocument.getElementById(id) ?? [])
  if (labels.length > 0) return normalize(labels.map(textOf).join(' '))
  const label = element.getAttribute('aria-label')
  if (label) return normalize(label)
  const own = 'labels' in element ? [...((element.labels as NodeListOf<Element> | null) ?? [])].map(textOf) : []
  const texts = [own.join(' '), textOf(element), element.getAttribute('placeholder'), element.getAttribute('title')]
  return normalize(texts.find(Boolean) ?? '')
}

/** Where an element is in the frame, in the frame's own px. */
export function rectOf(element: Element): Rect {
  const { x, y, width, height } = element.getBoundingClientRect()
  return { x, y, width, height }
}
