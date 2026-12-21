import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { CUTS } from '../config'
import { motion } from '../stage/tokens'
import {
  around,
  blurAt,
  type Camera,
  cameraAt,
  cameraOn,
  nextStop,
  project,
  type Rect,
  type Stop,
  type StopOptions,
} from './camera'

const size = { width: 430, height: 760 }
const stage = CUTS.long
const area: Rect = { x: 100, y: 50, width: 1000, height: 800 }
const wide: Rect = { x: 0, y: 0, ...size }
const card: Rect = { x: 20, y: 100, width: 380, height: 90 }
const END = 200

const near = (actual: number, expected: number, tolerance = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`)
const nearCamera = (actual: Camera, expected: Camera) => {
  for (const key of ['x', 'y', 'scale'] as const) near(actual[key], expected[key])
}

type TestShot = Omit<StopOptions, 'area'> & { rect: Rect }
const track = (...shots: TestShot[]) =>
  shots.reduce<Stop[]>((stops, { rect, ...shot }) => [...stops, nextStop(stops, rect, { area, ...shot })], [])

describe('around', () => {
  test('is the smallest rectangle around all of them', () => {
    assert.deepEqual(around([card, { x: 300, y: 40, width: 50, height: 20 }]), {
      x: 20,
      y: 40,
      width: 380,
      height: 150,
    })
  })

  test('is null while one of them is missing, or with none', () => {
    assert.equal(around([card, null]), null)
    assert.equal(around([]), null)
  })
})

describe('cameraOn', () => {
  test('fits the rectangle into the area, in its middle', () => {
    const camera = cameraOn({ x: 10, y: 20, width: 500, height: 100 }, { area, padding: 50 })
    near(camera.scale, 900 / 500)
    assert.deepEqual(project(camera, { x: 10, y: 20, width: 500, height: 100 }), {
      x: 150,
      y: 360,
      width: 900,
      height: 180,
    })
  })

  test('goes no closer than maxScale', () => {
    near(cameraOn({ x: 0, y: 0, width: 10, height: 10 }, { area }).scale, 3)
    near(cameraOn({ x: 0, y: 0, width: 10, height: 10 }, { area, maxScale: 2 }).scale, 2)
  })
})

describe('the moves', () => {
  const still = { push: false }

  test('punchIn goes to a closer shot in 10 frames, 3 % too far and back', () => {
    const stops = track({ at: 0, rect: wide, ...still }, { at: 30, rect: card, ...still })
    const { move, frames, to } = stops[1]
    assert.deepEqual([move, frames, frames], ['punchIn', 10, motion.punchIn.frames])
    const at = (frame: number) => cameraAt(stops, frame, END)
    const way = (frame: number) =>
      Math.log(at(frame).scale / stops[0].to.scale) / Math.log(to.scale / stops[0].to.scale)

    nearCamera(at(30), stops[0].to)
    near(way(35), 1.03 * (1 - 2 ** (-10 * (5 / 6))))
    near(way(36), 1.03)
    nearCamera(at(40), to)
    nearCamera(at(END), to)
  })

  test('pullBack goes to a wider shot in 14 frames', () => {
    const stops = track({ at: 0, rect: card, ...still }, { at: 30, rect: wide, ...still })
    const { move, frames, to } = stops[1]
    assert.deepEqual([move, frames, frames], ['pullBack', 14, motion.pullBack.frames])
    const at = (frame: number) => cameraAt(stops, frame, END)

    nearCamera(at(30), stops[0].to)
    near(at(37).scale, Math.sqrt(stops[0].to.scale * to.scale))
    nearCamera(at(44), to)
  })

  test('glide pans at the same scale in 16 frames, or as many as the shot says', () => {
    const below = { ...card, y: 400 }
    const stops = track({ at: 0, rect: card, ...still }, { at: 30, rect: below, ...still })
    const { move, frames, to } = stops[1]
    assert.deepEqual([move, frames, frames], ['glide', 16, motion.glide.frames])
    const at = (frame: number) => cameraAt(stops, frame, END)

    nearCamera(at(30), stops[0].to)
    nearCamera(at(38), { ...to, y: (stops[0].to.y + to.y) / 2 })
    nearCamera(at(46), cameraOn(below, { area }))
    assert.equal(track({ at: 0, rect: card }, { at: 30, rect: below, frames: 20 })[1].frames, 20)
  })

  test('glide keeps the scale the push has reached', () => {
    const stops = track({ at: 0, rect: card }, { at: 30, rect: { ...card, y: 400 }, ...still })
    for (const frame of [30, 38, 46]) near(cameraAt(stops, frame, END).scale, stops[0].to.scale * 1.03)
  })

  test('cut is there on its first frame', () => {
    const stops = track({ at: 0, rect: wide, ...still }, { at: 30, rect: card, move: 'cut', ...still })
    nearCamera(cameraAt(stops, 29, END), stops[0].to)
    for (const frame of [30, 31]) nearCamera(cameraAt(stops, frame, END), stops[1].to)
  })

  test('push zooms in by 3 % from the landing to the next move, around the target', () => {
    const stops = track({ at: 0, rect: wide }, { at: 30, rect: card }, { at: 100, rect: wide })
    const { to } = stops[1]
    const at = (frame: number) => cameraAt(stops, frame, END)

    nearCamera(at(40), to)
    near(at(70).scale, to.scale * 1.015)
    near(at(100).scale, to.scale * 1.03)
    for (const frame of [40, 70, 100]) {
      const { x, y, width, height } = project(at(frame), card)
      near(x + width / 2, area.x + area.width / 2)
      near(y + height / 2, area.y + area.height / 2)
    }
    // The last one goes on until the end of the scene.
    near(at(END).scale, stops[2].to.scale * 1.03)
  })

  test('a move that starts early goes on from where the camera is', () => {
    const first = track({ at: 0, rect: wide }, { at: 30, rect: card })
    const stops = [...first, nextStop(first, wide, { at: 33, area })]
    nearCamera(cameraAt(stops, 33, END), cameraAt(first, 33, END))
    nearCamera(cameraAt(stops, 47, END), stops[2].to)
  })
})

describe('blurAt', () => {
  const full: Rect = { x: 0, y: 0, width: stage.width, height: stage.height }
  const stops = [
    nextStop([], full, { at: 0, area: full }),
    { ...nextStop([], full, { at: 30, area: full }), move: 'punchIn' as const, frames: 10 },
  ]
  stops[1].to = { x: -stage.width / 2, y: -stage.height / 2, scale: 2 }
  const blur = (frame: number, max?: number) => blurAt(stops, frame, END, { size: full, stage, max })

  test('is the most on the fastest frame of a full punch-in, and none where it lands', () => {
    const frames = Array.from({ length: 10 }, (_, i) => blur(30 + i))
    // The push before it makes it start a little closer.
    near(Math.max(...frames), motion.blur, 0.6)
    assert.equal(Math.max(...frames), frames[0])
    assert.ok(frames[1] < frames[0])
    assert.equal(blur(40), 0)
  })

  test('is none during a push, and with a blur of 0', () => {
    for (const frame of [0, 15, 29, 60]) assert.equal(blur(frame), 0)
    assert.equal(blur(30, 0), 0)
  })
})
