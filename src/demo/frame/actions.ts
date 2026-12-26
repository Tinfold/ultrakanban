/*
 * What a person does to the app, as DOM events. They are made with the constructors of the frame's own window, and end
 * before the function returns; what the app makes of them follows a moment later.
 */

export type FrameWindow = Window & typeof globalThis

const centreOf = (element: Element) => {
  const { x, y, width, height } = element.getBoundingClientRect()
  return { clientX: x + width / 2, clientY: y + height / 2 }
}

function sendMouse(
  win: FrameWindow,
  element: Element,
  type: string,
  init: { at: Element; buttons?: number; relatedTarget?: Element | null },
) {
  const { at, ...rest } = init
  const shared = { bubbles: true, cancelable: true, composed: true, view: win, detail: 1, ...centreOf(at), ...rest }
  return element.dispatchEvent(
    type.startsWith('pointer')
      ? new win.PointerEvent(type, { ...shared, pointerId: 1, pointerType: 'mouse', isPrimary: true })
      : new win.MouseEvent(type, shared),
  )
}

/** Moves the mouse onto an element, off the one it was on before. */
export function hover(win: FrameWindow, element: Element, before: Element | null) {
  if (before !== element) {
    for (const type of ['pointerout', 'mouseout']) {
      if (before?.isConnected) sendMouse(win, before, type, { at: element, relatedTarget: element })
    }
    for (const type of ['pointerover', 'mouseover']) {
      sendMouse(win, element, type, { at: element, relatedTarget: before })
    }
  }
  for (const type of ['pointermove', 'mousemove']) sendMouse(win, element, type, { at: element })
}

const FOCUSABLE = 'a[href], button, input, select, textarea, [tabindex], [contenteditable="true"]'

export function click(win: FrameWindow, element: Element) {
  const send = (type: string, buttons = 0) => sendMouse(win, element, type, { at: element, buttons })
  const pointerDown = send('pointerdown', 1)
  // As in a browser: a prevented pointerdown sends no mouse events, and a prevented mousedown moves no focus.
  if (pointerDown && send('mousedown', 1)) focus(element.closest<HTMLElement>(FOCUSABLE))
  send('pointerup')
  if (pointerDown) send('mouseup')
  send('click')
}

/** Without scrolling to it: that would scroll the stage around the frame, too. */
const focus = (element: HTMLElement | null) => element?.focus({ preventScroll: true })

const EDITABLE = 'input, textarea, [contenteditable="true"]'

/** Makes `text` the content of a text field or of the rich text editor, or of the one inside the element. */
export function type(win: FrameWindow, element: Element, text: string) {
  const field = element.matches(EDITABLE) ? element : element.querySelector(EDITABLE)
  if (!field) throw new Error('There is no text field to type in')
  if (win.document.activeElement !== field) focus(field as HTMLElement)

  if (field instanceof win.HTMLInputElement || field instanceof win.HTMLTextAreaElement) {
    if (field.value === text) return
    const { prototype } = field instanceof win.HTMLInputElement ? win.HTMLInputElement : win.HTMLTextAreaElement
    // React puts a setter of its own on the element, and ignores an input event whose value that one has seen.
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(field, text)
    field.dispatchEvent(new win.InputEvent('input', { bubbles: true, inputType: 'insertText' }))
    return
  }

  const before = field.textContent
  if (before === text) return
  const selection = win.getSelection()!
  selection.selectAllChildren(field)
  const goesOn = before !== '' && text.startsWith(before)
  if (goesOn) selection.collapseToEnd()
  win.document.execCommand(text ? 'insertText' : 'delete', false, goesOn ? text.slice(before.length) : text)
}

export type Modifiers = { shift?: boolean; ctrl?: boolean; alt?: boolean; meta?: boolean }

const codeOf = (key: string) => {
  if (/^[a-z]$/i.test(key)) return `Key${key.toUpperCase()}`
  if (/^\d$/.test(key)) return `Digit${key}`
  return key === ' ' ? 'Space' : key === '/' ? 'Slash' : key
}

/** Presses a key where the focus is. `key` is a `KeyboardEvent.key`, such as `c`, `Escape` or `ArrowRight`. */
export function press(win: FrameWindow, key: string, { shift, ctrl, alt, meta }: Modifiers = {}) {
  const element = win.document.activeElement ?? win.document.body
  const init = { key, code: codeOf(key), shiftKey: shift, ctrlKey: ctrl, altKey: alt, metaKey: meta }
  for (const type of ['keydown', 'keyup']) {
    element.dispatchEvent(
      new win.KeyboardEvent(type, { ...init, bubbles: true, cancelable: true, composed: true, view: win }),
    )
  }
}

/** Goes to another page of the app, whose router (wouter) has patched `pushState` to send the event it listens to. */
export const navigate = (win: FrameWindow, path: string) => win.history.pushState(null, '', path)

const scrolls = (overflow: string) => overflow === 'auto' || overflow === 'scroll'

/**
 * Scrolls everything around an element until it is in the middle, or as near as it goes. Not `scrollIntoView`: that
 * scrolls the stage around the frame, too.
 */
export function scrollToElement(win: FrameWindow, element: Element) {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const { overflowX, overflowY } = win.getComputedStyle(parent)
    if (!scrolls(overflowX) && !scrolls(overflowY)) continue
    const inner = element.getBoundingClientRect()
    const outer = parent.getBoundingClientRect()
    parent.scrollBy({
      left: inner.x + inner.width / 2 - (outer.x + outer.width / 2),
      top: inner.y + inner.height / 2 - (outer.y + outer.height / 2),
      behavior: 'instant',
    })
  }
}

/** Scrolls the page: the biggest area of it that scrolls up and down, in the open dialog if there is one. */
export function scrollToTop(win: FrameWindow, top: number) {
  const { document } = win
  const within = [...document.querySelectorAll('[role="dialog"]')].at(-1) ?? document.documentElement
  const scrollers = [within, ...within.querySelectorAll('*')].filter(
    (element) => element.scrollHeight > element.clientHeight && scrolls(win.getComputedStyle(element).overflowY),
  )
  const area = (element: Element) => element.clientWidth * element.clientHeight
  const biggest = scrollers.sort((a, b) => area(b) - area(a)).at(0) ?? document.scrollingElement
  biggest?.scrollTo({ top, behavior: 'instant' })
}
