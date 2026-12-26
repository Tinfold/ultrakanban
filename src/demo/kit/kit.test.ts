import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CUTS } from '../config'
import { motion } from '../stage/tokens'
import { countAt, countTicks } from './count'
import { cursorAt, pressScale, travelFrames, type CursorStop } from './cursorPath'
import { placeCallout, safeRect, titleRect } from './geometry'
import { popAt, presence, shake } from './presence'
import { fitSize, parseWords } from './text'

test('a caption splits into words, with the accent running through its phrase', () => {
  const words = parseWords('Describe a *big goal*. Now.')
  assert.deepEqual(
    words.map((word) => word.map(({ text }) => text).join('')),
    ['Describe', 'a', 'big', 'goal.', 'Now.'],
  )
  assert.deepEqual(words[2], [{ text: 'big', accent: [0, 3 / 8] }])
  assert.deepEqual(words[3], [{ text: 'goal', accent: [4 / 8, 1] }, { text: '.' }])
})

test('a no-break space keeps two words together', () => {
  const words = parseWords('Music by Kevin\u00a0MacLeod.')
  assert.deepEqual(
    words.map((word) => word.map(({ text }) => text).join('')),
    ['Music', 'by', 'Kevin\u00a0MacLeod.'],
  )
})

test('display type takes the largest size that fits', () => {
  const [long, short] = [titleRect(CUTS.long).width, titleRect(CUTS.short).width]
  assert.equal(fitSize('Merge.', long), 160)
  assert.equal(fitSize('ultrakanban', short), 112)
  assert.ok(fitSize('An unreasonably long title for a card', long) < 160)
})

test('the safe area and the title area are inside the stage', () => {
  assert.deepEqual(safeRect(CUTS.short), { x: 60, y: 250, width: 870, height: 1230 })
  const { x, width } = titleRect(CUTS.short)
  assert.equal(x + width / 2, CUTS.short.width / 2)
})

test('a callout goes to the side that has room, and its line stays in the safe area', () => {
  const bounds = safeRect(CUTS.long)
  const label = { width: 300, height: 72 }
  const card = { width: 300, height: 100 }
  const sideOf = (x: number, y: number, width = card.width) =>
    placeCallout({ ...card, x, y, width }, label, bounds).side
  assert.equal(sideOf(200, 500), 'right')
  assert.equal(sideOf(1500, 500), 'left')
  assert.equal(sideOf(100, 800, 1700), 'top')
  assert.equal(sideOf(100, 60, 1700), 'bottom')
  for (const cut of [CUTS.long, CUTS.short]) {
    const safe = safeRect(cut)
    for (const x of [-200, 0, cut.width / 2, cut.width]) {
      for (const y of [-200, 0, cut.height / 2, cut.height]) {
        const { start, end } = placeCallout({ ...card, x, y }, label, safe)
        for (const point of [start, end]) {
          assert.ok(point.x >= safe.x && point.x <= safe.x + safe.width)
          assert.ok(point.y >= safe.y && point.y <= safe.y + safe.height)
        }
      }
    }
  }
})

test('an arrival ends at rest and an exit ends at `until`', () => {
  assert.equal(popAt(0), 0)
  assert.equal(popAt(motion.pop.frames), 1)
  assert.equal(presence(9, 10).visible, false)
  assert.deepEqual(presence(36, 10, 40), { age: 26, visible: true, out: 0 })
  assert.ok(presence(39, 10, 40).out > 0)
  assert.equal(presence(40, 10, 40).visible, false)
})

test('a shake is over after its frames', () => {
  const offsets = [9, 10, 11, 12, 13].map((frame) => shake(frame, { from: 10 }).x)
  assert.deepEqual(offsets, [0, 8, -5, 3, 0])
})

test('the cursor is where it clicks on the frame it arrives, and never goes past it', () => {
  const path: CursorStop[] = [
    { at: 30, to: { x: 100, y: 500 }, click: true },
    { at: 60, to: { x: 1600, y: 400, width: 200, height: 200 }, click: true },
  ]
  assert.deepEqual(cursorAt(path, 30, 1920), { x: 100, y: 500 })
  // It stays until the click is over.
  assert.deepEqual(cursorAt(path, 30 + motion.press.frames + motion.release.frames, 1920), { x: 100, y: 500 })
  assert.deepEqual(cursorAt(path, 60, 1920), { x: 1700, y: 500 })
  let last = 100
  for (let frame = 31; frame <= 70; frame++) {
    const { x } = cursorAt(path, frame, 1920)
    assert.ok(x >= last && x <= 1700)
    last = x
  }
  assert.equal(travelFrames(100, 1920), motion.hop.frames)
  assert.equal(travelFrames(1920, 1920), motion.cross.frames)
})

test('a press goes down to its scale and bounces back to full size', () => {
  assert.equal(pressScale(0), 1)
  assert.equal(pressScale(motion.press.frames), motion.press.scale)
  assert.equal(pressScale(motion.press.frames + motion.release.frames), 1)
  assert.ok(pressScale(motion.press.frames + 3) > 1)
})

test('a counter ends on its value and ticks at most every 3 frames', () => {
  const written = (value: number) => (age: number) => String(Math.round(countAt(age, 0, value, 15)))
  assert.equal(written(1284)(15), '1284')
  assert.deepEqual(countTicks(written(0), 15), [])
  assert.equal(countTicks(written(1), 15).length, 1)
  const ticks = countTicks(written(1284), 15)
  ticks.slice(1).forEach((tick, i) => assert.ok(tick - ticks[i] >= 3))
})
