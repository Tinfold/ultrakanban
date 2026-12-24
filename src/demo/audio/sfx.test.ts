import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { SOUND_IDS } from './ids'

type Sound = { file: string; gain: number }

const sounds: Record<string, Sound> = JSON.parse(readFileSync(path.join(import.meta.dirname, 'sfx.json'), 'utf8'))

test('sfx.json has exactly the sound ids', () => {
  assert.deepEqual(Object.keys(sounds).sort(), [...SOUND_IDS].sort())
})

test('every sound has its file and a gain from 0 to 1', () => {
  for (const [id, { file, gain }] of Object.entries(sounds)) {
    assert.ok(existsSync(path.join(import.meta.dirname, file)), `${id}: ${file} is missing`)
    assert.ok(gain >= 0 && gain <= 1, `${id}: gain ${gain}`)
  }
})
