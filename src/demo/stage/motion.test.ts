import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  bars,
  beats,
  easeInCubic,
  easeInOutCubic,
  easeOutBack,
  easeOutExpo,
  gridAt,
  interpolate,
  linear,
  readFrames,
  seconds,
  spring,
} from './motion'
import { motion } from './tokens'

const near = (actual: number, expected: number, tolerance = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`)

describe('interpolate', () => {
  test('maps each pair of points and stays at the ends', () => {
    const at = (frame: number) => interpolate(frame, [10, 20, 40], [0, 100, 50])
    assert.deepEqual([0, 10, 15, 20, 30, 40, 99].map(at), [0, 0, 50, 100, 75, 50, 50])
  })

  test('goes on in a straight line without clamp', () => {
    const at = (frame: number) => interpolate(frame, [0, 10], [0, 100], { clamp: false, easing: easeInCubic })
    near(at(-5), -50)
    near(at(5), 12.5)
    near(at(15), 150)
  })

  test('eases within a range', () => {
    near(interpolate(4, [0, 8], [0, 1], { easing: easeOutExpo }), 1 - 2 ** -5)
  })

  test('rejects ranges that make no sense', () => {
    assert.throws(() => interpolate(0, [0, 1], [0]))
    assert.throws(() => interpolate(0, [0], [0]))
    assert.throws(() => interpolate(0, [5, 5], [0, 1]), /increasing/)
  })
})

test('every easing goes from 0 to 1, and only easeOutBack overshoots', () => {
  for (const easing of [linear, easeOutExpo, easeInCubic, easeInOutCubic, easeOutBack]) {
    near(easing(0), 0)
    near(easing(1), 1)
    const highest = Math.max(...Array.from({ length: 101 }, (_, i) => easing(i / 100)))
    if (easing === easeOutBack) assert.ok(highest > 1.05)
    else assert.ok(highest <= 1)
  }
})

describe('spring', () => {
  const curve = (options: { stiffness?: number; damping?: number; mass?: number } = {}) =>
    Array.from({ length: 120 }, (_, frame) => spring({ frame, fps: 30, ...options }))

  test('the pop overshoots by about 3 % and rests within its frames', () => {
    const { frames, ...settings } = motion.pop
    near(settings.damping / (2 * Math.sqrt(settings.stiffness * settings.mass)), 0.75, 0.001)
    const values = curve(settings)
    assert.equal(values[0], 0)
    near(Math.max(...values), 1.028, 0.002)
    for (const value of values.slice(frames)) near(value, 1, 0.01)
    assert.deepEqual(curve(), values)
  })

  test('never overshoots when critically damped or overdamped', () => {
    for (const damping of [20, 40]) {
      const values = curve({ stiffness: 100, damping })
      assert.ok(values.every((value, i) => value <= 1 && (i === 0 || value > values[i - 1])))
      near(values[119], 1, 0.01)
    }
  })

  test('waits at 0 before its first frame', () => assert.equal(spring({ frame: -5, fps: 30 }), 0))
})

test('lengths are whole frames on the grid of 120 BPM', () => {
  assert.deepEqual([seconds(2), bars(1), beats(4), beats(1), seconds(0.5)], [60, 60, 60, 15, 15])
  assert.deepEqual([0, 14, 15, 59, 60].map(gridAt), [
    { bar: 1, beat: 1 },
    { bar: 1, beat: 1 },
    { bar: 1, beat: 2 },
    { bar: 1, beat: 4 },
    { bar: 2, beat: 1 },
  ])
})

test('readFrames counts words and not accent marks', () => {
  assert.equal(readFrames('A *fast* kanban board.'), 15 + 4 * 9)
  assert.equal(readFrames('Meet * ultrakanban *.'), readFrames('Meet  ultrakanban .'))
})
