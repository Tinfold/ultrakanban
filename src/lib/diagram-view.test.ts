import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clampScale, fitScale, VIEW_PADDING, wheelZoom, zoomedScroll } from './diagram-view'

test('fits the whole diagram, whichever side is the tighter one', () => {
  const view = { width: 424, height: 324 }
  assert.equal(fitScale(view, { width: 800, height: 100 }), 0.5)
  assert.equal(fitScale(view, { width: 100, height: 1200 }), 0.25)
})

test('enlarges a small diagram only so far, and stays positive in a view with no room', () => {
  assert.equal(fitScale({ width: 1000, height: 800 }, { width: 50, height: 50 }), 2)
  assert.equal(fitScale({ width: 0, height: 0 }, { width: 50, height: 50 }), 0.01)
})

test('zooms out as far as fitting takes, and in to eight times', () => {
  assert.equal(clampScale(0.01, 1), 0.25)
  assert.equal(clampScale(0.01, 0.1), 0.1)
  assert.equal(clampScale(20, 1), 8)
  assert.equal(clampScale(1.5, 1), 1.5)
})

test('keeps the point under the anchor in place while zooming', () => {
  const view = 400
  const scroll = zoomedScroll({
    scroll: 100,
    anchor: 50,
    length: 1000,
    from: { scale: 1, view },
    to: { scale: 2, view },
  })
  const point = 100 + 50 - VIEW_PADDING
  assert.equal(scroll + 50 - VIEW_PADDING, point * 2)
})

test('zooms from a centred diagram around the point under the anchor', () => {
  // 200px of diagram in 400px of view starts at 100px, so the middle of the view is the middle of the diagram.
  const scroll = zoomedScroll({
    scroll: 0,
    anchor: 200,
    length: 200,
    from: { scale: 1, view: 400 },
    to: { scale: 4, view: 400 },
  })
  assert.equal(scroll + 200 - VIEW_PADDING, 400)
})

test('a wheel zooms in upwards and out downwards, by no more than a step', () => {
  assert.ok(wheelZoom(-4, 0) > 1)
  assert.ok(wheelZoom(4, 0) < 1)
  assert.equal(wheelZoom(-120, 0), wheelZoom(-25, 0))
  assert.equal(wheelZoom(3, 1), wheelZoom(25, 0))
})
