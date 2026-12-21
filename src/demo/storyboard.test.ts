import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import type { CutId } from './config'
import { readFrames } from './stage/motion'
import { STORYBOARD } from './storyboard'
import { cutTimeline, sceneIndexAt } from './timeline'

const cuts: CutId[] = ['long', 'short']
const lengthInSeconds = (cut: CutId) => cutTimeline(cut).reduce((sum, { frames }) => sum + frames, 0) / 30

test('ids are unique and match NN-kebab-case', () => {
  const ids = STORYBOARD.map(({ id }) => id)
  assert.equal(new Set(ids).size, ids.length)
  for (const id of ids) assert.match(id, /^\d\d(-[a-z0-9]+)+$/)
})

test('every length is an even number of seconds', () => {
  for (const { id, long, short } of STORYBOARD) {
    for (const part of [long, short]) if (part) assert.ok(part.seconds > 0 && part.seconds % 2 === 0, id)
  }
})

test('the long cut is 180 to 240 seconds, the short one at most 60', () => {
  assert.ok(lengthInSeconds('long') >= 180 && lengthInSeconds('long') <= 240)
  assert.ok(lengthInSeconds('short') <= 60)
})

test('exactly one row is in the long cut only', () => {
  assert.equal(STORYBOARD.filter(({ short }) => !short).length, 1)
})

test('every row has its scene: long.tsx, and short.tsx when it is in the short cut', () => {
  // Found by their paths (scenes.ts): a row without its file plays a placeholder.
  const scenes = path.join(import.meta.dirname, 'scenes')
  const missing = STORYBOARD.flatMap(({ id, short }) =>
    (['long', ...(short ? ['short'] : [])] as const)
      .map((cut) => path.join(id, `${cut}.tsx`))
      .filter((file) => !existsSync(path.join(scenes, file))),
  )
  assert.deepEqual(missing, [], `scenes without their file: ${missing.join(', ')}`)
})

test("a scene's captions can be read in its time", () => {
  for (const cut of cuts) {
    for (const { id, captions, frames } of cutTimeline(cut)) {
      const needed = captions.reduce((sum, caption) => sum + readFrames(caption), 0)
      assert.ok(needed <= frames, `${id} (${cut}) needs ${needed} frames and has ${frames}`)
    }
  }
})

test('the timeline puts scenes back to back and finds the one at a frame', () => {
  for (const cut of cuts) {
    const scenes = cutTimeline(cut)
    scenes.forEach((scene, i) => {
      assert.equal(scene.startFrame, i === 0 ? 0 : scenes[i - 1].startFrame + scenes[i - 1].frames)
      assert.equal(sceneIndexAt(scenes, scene.startFrame), i)
      assert.equal(sceneIndexAt(scenes, scene.startFrame + scene.frames - 1), i)
    })
    assert.equal(sceneIndexAt(scenes, -1), 0)
    assert.equal(sceneIndexAt(scenes, 1e9), scenes.length - 1)
  }
})
