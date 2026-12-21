import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'

type Music = {
  file: string
  bpm: number
  start: { long: number; short: number }
  gain: number
  title: string
  artist: string
  license: string
  licenseUrl: string
  source: string
  url: string
  sha256: string
  changes: string
  credit: string
}

const FIELDS = [
  'file',
  'bpm',
  'start',
  'gain',
  'title',
  'artist',
  'license',
  'licenseUrl',
  'source',
  'url',
  'sha256',
  'changes',
  'credit',
]
const LICENSES = ['CC0', 'CC BY 3.0', 'CC BY 4.0']

const music: Music = JSON.parse(readFileSync(path.join(import.meta.dirname, 'music.json'), 'utf8'))

test('music.json has every field', () => {
  for (const field of FIELDS) {
    const value = (music as Record<string, unknown>)[field]
    assert.ok(value !== undefined && value !== '', `${field} is missing`)
  }
  assert.match(music.sha256, /^[0-9a-f]{64}$/)
  assert.ok(music.gain > 0 && music.gain <= 1, `gain ${music.gain}`)
})

test('the music is at 120 BPM and both cuts start on a bar line', () => {
  assert.equal(music.bpm, 120)
  for (const cut of ['long', 'short'] as const) {
    const start = music.start[cut]
    assert.ok(Number.isInteger(start) && start >= 0 && start % 2 === 0, `${cut} starts at ${start}`)
  }
})

test('the licence is an open one and the credit names the track', () => {
  assert.ok(LICENSES.includes(music.license), `licence ${music.license}`)
  assert.match(music.licenseUrl, /^https:\/\/creativecommons\.org\//)
  assert.ok(music.credit.includes(music.title), `the credit does not name ${music.title}`)
  assert.ok(music.credit.includes(music.artist), `the credit does not name ${music.artist}`)
  assert.ok(music.credit.includes(`(${music.license})`), 'the credit does not give the licence')
})

test('the track exists and is under 8 MB', () => {
  const { size } = statSync(path.join(import.meta.dirname, music.file))
  assert.ok(size < 8 * 1024 * 1024, `${music.file} is ${size} bytes`)
})
