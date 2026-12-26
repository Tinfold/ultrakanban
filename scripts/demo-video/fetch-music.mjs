#!/usr/bin/env node
/**
 * Makes the demo video's music, src/demo/audio/music/track.m4a, and its manifest music.json, from a candidate in
 * src/demo/audio/music/CREDITS.md.
 *
 *   npm run demo:music [-- --candidate 2] [--preview <file.mp4>] [--out <dir>]
 *
 * Downloads the candidate's original from its pinned address into a temporary folder, checks its SHA-256, and prepares
 * it: cut so that its first downbeat is at 0 s, stretched to exactly 120 BPM (ffmpeg's rubberband filter, or atempo
 * when ffmpeg has no rubberband), trimmed to what the two cuts need plus a bar (at most 4:00), a 20 ms fade at both
 * ends, 48 kHz stereo AAC at 256 kb/s. Then it measures the onsets near bars 1, 32 and 100 against the 120 BPM grid and
 * stops when one is more than 30 ms off.
 *
 * --preview writes the 30 loudest seconds of the prepared track as an MP4 instead: a click on every beat of the grid
 * for the first 10 seconds and the title drawn on it, to hear whether the tempo drifts. --out writes track.m4a and
 * music.json to another folder, which leaves the committed ones alone.
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { barOffsets, decode, onsetEnvelope } from './beat-grid.mjs'

const ROOT = path.resolve(import.meta.dirname, '../..')
const AUDIO = path.join(ROOT, 'src/demo/audio')
const BPM = 120
const BAR = (4 * 60) / BPM
/** How long the cuts are, in seconds: the long one is 3:40, the short one a minute. */
const LENGTH = { long: 220, short: 60 }
const LONGEST = 240
const FADE = 0.02
/** The bars whose onsets are checked against the grid, and how far off one may be. */
const CHECK_BARS = [1, 32, 100]
const TOLERANCE = 0.03
/** A plain request: nothing about this project is sent with the download. */
const USER_AGENT = 'Mozilla/5.0'

const INCOMPETECH = {
  artist: 'Kevin MacLeod',
  license: 'CC BY 4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
}

/**
 * The candidates in the order of CREDITS.md. `bpm` is the tempo measured with beat-grid.mjs, `downbeat` where the
 * first downbeat of the original is, in seconds. `start` is where each cut begins in the prepared track (whole bars).
 */
const CANDIDATES = [
  {
    ...INCOMPETECH,
    title: 'Inspired',
    source: 'https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1600022',
    url: 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Inspired.mp3',
    sha256: '40b1af74145cedac77814d060155ad4658e04efa14d1b649decedc98fbb25f69',
    bpm: 120,
    downbeat: 0.018,
    start: { long: 0, short: 160 },
  },
  {
    ...INCOMPETECH,
    title: 'Motivator',
    source: 'https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1100803',
    url: 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Motivator.mp3',
    sha256: 'f34e279c759a7bb0fdeb6cea0b5a4e6264d7677408fbb48ecf13f5c538d13478',
    bpm: 126,
    downbeat: 0.016,
    start: { long: 0, short: 162 },
  },
  {
    ...INCOMPETECH,
    title: 'Realizer',
    source: 'https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1900024',
    url: 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Realizer.mp3',
    sha256: '6ec41cbd5fef962ec258492693c6cc050c6b27403dbbca1f42dd48af8eba409e',
    bpm: 125,
    downbeat: 0.02,
    start: { long: 0, short: 126 },
  },
]

class MusicError extends Error {}

/** Runs ffmpeg, resolving with its stderr. */
function ffmpeg(args, what) {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', ['-hide_banner', '-nostdin', '-y', ...args], { stdio: ['ignore', 'ignore', 'pipe'] })
    let errors = ''
    child.stderr.on('data', (data) => (errors += data))
    child.once('error', (error) => reject(new MusicError(`ffmpeg failed ${what}: ${error.message}`)))
    child.once('close', (code) => {
      if (code === 0) return resolve(errors)
      reject(new MusicError(`ffmpeg failed ${what}: ${errors.trim().split('\n').slice(-5).join('\n')}`))
    })
  })
}

/** Downloads `candidate.url` into `dir` and checks its SHA-256. */
async function download(candidate, dir) {
  let response
  try {
    response = await fetch(candidate.url, { headers: { 'User-Agent': USER_AGENT } })
  } catch (error) {
    throw new MusicError(`The download of ${candidate.url} failed: ${error.cause?.message ?? error.message}`)
  }
  if (!response.ok) throw new MusicError(`The download of ${candidate.url} failed: HTTP ${response.status}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  if (sha256 !== candidate.sha256) {
    throw new MusicError(
      `${candidate.url} is not the file that was chosen: its SHA-256 is ${sha256}, not ${candidate.sha256}. ` +
        'Check the file and, if it is right, the pinned checksum in fetch-music.mjs and CREDITS.md.',
    )
  }
  const file = path.join(dir, `original${path.extname(new URL(candidate.url).pathname) || '.audio'}`)
  await writeFile(file, bytes)
  return file
}

/** The filter that stretches by `ratio` (the new tempo over the old one), or null when it needs none. */
async function stretch(ratio) {
  if (Math.abs(ratio - 1) < 1e-9) return null
  const filters = await new Promise((resolve) => {
    const child = spawn('ffmpeg', ['-hide_banner', '-filters'], { stdio: ['ignore', 'pipe', 'ignore'] })
    let out = ''
    child.stdout.on('data', (data) => (out += data))
    child.once('error', () => resolve(''))
    child.once('close', () => resolve(out))
  })
  return /\srubberband\s/.test(filters) ? `rubberband=tempo=${ratio}` : `atempo=${ratio}`
}

/** Prepares `original` as `out`: see the top of this file. */
async function prepare(candidate, original, out) {
  const length = Math.min(
    LONGEST,
    Math.max(candidate.start.long + LENGTH.long, candidate.start.short + LENGTH.short) + BAR,
  )
  const tempo = await stretch(BPM / candidate.bpm)
  const filter = [
    'aresample=48000',
    `atrim=start=${candidate.downbeat}`,
    'asetpts=PTS-STARTPTS',
    tempo,
    `atrim=duration=${length}`,
    // A logarithmic curve keeps the first downbeat's attack: a linear one softens it enough to move it 30 ms later.
    `afade=t=in:d=${FADE}:curve=log`,
    `afade=t=out:st=${length - FADE}:d=${FADE}`,
    'aformat=sample_rates=48000:channel_layouts=stereo',
  ]
  await ffmpeg(
    [
      '-i',
      original,
      '-af',
      filter.filter(Boolean).join(','),
      '-map_metadata',
      '-1',
      '-c:a',
      'aac',
      '-b:a',
      '256k',
      '-fflags',
      '+bitexact',
      '-flags:a',
      '+bitexact',
      out,
    ],
    'preparing the track',
  )
  return { length, tempo: tempo ?? 'none' }
}

/** Measures the onsets near CHECK_BARS against the grid and stops when one is off. */
async function checkGrid(file) {
  const envelope = onsetEnvelope(await decode(file))
  const offsets = barOffsets(envelope, { bpm: BPM, bars: CHECK_BARS })
  for (const { bar, time, error } of offsets) {
    const text = error === null ? 'no onset' : `${(error * 1000).toFixed(1)} ms from the grid`
    console.log(`  bar ${bar} (${time.toFixed(3)} s): ${text}`)
    if (error === null || Math.abs(error) > TOLERANCE) {
      throw new MusicError(`At bar ${bar} the track is not on the 120 BPM grid (${text})`)
    }
  }
}

/** The start of the loudest `seconds` of `file`, in whole bars. */
async function loudest(file, seconds) {
  const log = await ffmpeg(['-i', file, '-af', 'ebur128', '-f', 'null', '-'], 'measuring the loudness')
  const bars = []
  for (const match of log.matchAll(/t:\s*([\d.]+)\s+TARGET.*?M:\s*(-?[\d.]+)/g)) {
    const bar = Math.floor((Number(match[1]) - 0.4) / BAR)
    if (bar >= 0) bars[bar] = (bars[bar] ?? 0) + 10 ** (Number(match[2]) / 10)
  }
  const span = Math.round(seconds / BAR)
  let best = 0
  let bestSum = -1
  for (let first = 0; first + span <= bars.length; first++) {
    const sum = bars.slice(first, first + span).reduce((a, b) => a + (b ?? 0), 0)
    if (sum > bestSum) [best, bestSum] = [first, sum]
  }
  return best * BAR
}

/** The preview of `file`: its loudest 30 seconds, a click on every beat for the first 10, and the title. */
async function preview(candidate, rank, file, out) {
  const from = await loudest(file, 30)
  const label = `${rank}. ${candidate.title} by ${candidate.artist} (${candidate.bpm} to ${BPM} BPM, from ${from} s)`
  const text = label.replace(/[\\':%]/g, (c) => `\\${c}`)
  const click = `aevalsrc='if(lt(mod(t,0.5),0.015),(if(lt(mod(t,2),0.5),0.5,0.3))*sin(2*PI*2000*t),0)':s=48000:d=10`
  await ffmpeg(
    [
      '-ss',
      `${from}`,
      '-t',
      '30',
      '-i',
      file,
      '-f',
      'lavfi',
      '-i',
      click,
      '-f',
      'lavfi',
      '-i',
      'color=c=0x111318:s=1280x720:r=30:d=30',
      '-filter_complex',
      '[1:a]aformat=channel_layouts=stereo,volume=0.6[c];[0:a][c]amix=inputs=2:duration=first:normalize=0[a];' +
        `[2:v]drawtext=text='${text}':fontcolor=white:fontsize=36:x=(w-text_w)/2:y=(h-text_h)/2,` +
        `drawtext=text='click on every beat for 10 s':fontcolor=0x9aa0aa:fontsize=24:x=(w-text_w)/2:y=h/2+50:` +
        `enable='lt(t,10)'[v]`,
      '-map',
      '[v]',
      '-map',
      '[a]',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-shortest',
      out,
    ],
    'making the preview',
  )
  console.log(`Preview of ${candidate.title} (from ${from} s) in ${out}`)
}

/** The manifest of the prepared track. */
function manifest(candidate, length) {
  return {
    file: 'music/track.m4a',
    bpm: BPM,
    start: candidate.start,
    gain: 0.5,
    title: candidate.title,
    artist: candidate.artist,
    license: candidate.license,
    licenseUrl: candidate.licenseUrl,
    source: candidate.source,
    url: candidate.url,
    sha256: candidate.sha256,
    changes:
      (candidate.bpm === BPM
        ? 'Not stretched (it is at 120 BPM already); trimmed'
        : `Stretched from ${candidate.bpm} to 120 BPM and trimmed`) +
      ` to ${length} s from its first downbeat, with 20 ms fades at both ends`,
    credit: `Music: ${candidate.title} by ${candidate.artist} (${candidate.license})`,
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      candidate: { type: 'string', default: '1' },
      preview: { type: 'string' },
      out: { type: 'string' },
    },
  })
  const rank = Number(values.candidate)
  const candidate = CANDIDATES[rank - 1]
  if (!Number.isInteger(rank) || !candidate) {
    throw new MusicError(`There is no candidate ${values.candidate}: choose 1 to ${CANDIDATES.length}`)
  }
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'demo-music-'))
  try {
    console.log(`Candidate ${rank}: ${candidate.title} by ${candidate.artist}, from ${candidate.url}`)
    const original = await download(candidate, tmp)
    const dir = values.out ? path.resolve(values.out) : AUDIO
    const track = path.join(tmp, 'track.m4a')
    const { length, tempo } = await prepare(candidate, original, track)
    console.log(`Prepared ${length} s (stretch: ${tempo}); onsets against the 120 BPM grid:`)
    await checkGrid(track)
    if (values.preview) return await preview(candidate, rank, track, path.resolve(values.preview))
    // Only now that it is right: the track and its credit always change together.
    const out = path.join(dir, 'music/track.m4a')
    await mkdir(path.dirname(out), { recursive: true })
    await copyFile(track, out)
    await writeFile(path.join(dir, 'music.json'), `${JSON.stringify(manifest(candidate, length), null, 2)}\n`)
    console.log(`Wrote ${path.relative(ROOT, out)} and music.json`)
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(error instanceof MusicError ? `demo:music: ${error.message}` : error)
  process.exit(1)
})
