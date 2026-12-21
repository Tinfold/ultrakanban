#!/usr/bin/env node
/**
 * Measures a music file's beat: its tempo, where its beats fall, and how far its onsets are from a grid.
 *
 *   node scripts/demo-video/beat-grid.mjs <file> [--bpm 120] [--offset 0] [--bars 1,32,100]
 *
 * Without --bpm it finds the tempo (114 to 126 BPM) and the phase of the beat. With --bpm, it measures the onsets near
 * the given bars of that grid (bar 1 at --offset seconds) and prints how far each is from its bar line.
 *
 * The onsets come from the spectral flux of the decoded audio (mono, 22.05 kHz, a 1024-sample window every 128 samples).
 * fetch-music.mjs uses it to check the prepared track.
 */
import { spawn } from 'node:child_process'
import { parseArgs } from 'node:util'

const RATE = 22050
const WINDOW = 1024
const HOP = 128
/** Seconds per step of the onset envelope. */
export const STEP = HOP / RATE
/**
 * How long after an attack the flux peaks: the window slides over the attack, and its weight grows fastest three
 * quarters of the way in. Checked on a click track, where it puts every click within 2 ms.
 */
const LATENCY = ((3 * WINDOW) / 4 + HOP / 2) / RATE
/** Silence put before the audio, so that an attack at 0 s is measured like any other. */
const PAD = WINDOW
/** The time of step 0 of the envelope. */
const ORIGIN = LATENCY - PAD / RATE

/** Decodes `file` to mono float samples at 22.05 kHz. */
export function decode(file) {
  return new Promise((resolve, reject) => {
    const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-i', file, '-ac', '1', '-ar', `${RATE}`]
    const child = spawn('ffmpeg', [...args, '-f', 'f32le', '-'], { stdio: ['ignore', 'pipe', 'pipe'] })
    const chunks = []
    let errors = ''
    child.stdout.on('data', (chunk) => chunks.push(chunk))
    child.stderr.on('data', (chunk) => (errors += chunk))
    child.on('error', reject)
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(`ffmpeg could not decode ${file}: ${errors.trim()}`))
      const bytes = Buffer.concat(chunks)
      resolve(new Float32Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.length / 4)))
    })
  })
}

/** An in-place radix-2 FFT of `re` and `im`. */
function fft(re, im) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j], re[i]]
      ;[im[i], im[j]] = [im[j], im[i]]
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = (-2 * Math.PI) / len
    const wr = Math.cos(angle)
    const wi = Math.sin(angle)
    for (let i = 0; i < n; i += len) {
      let cr = 1
      let ci = 0
      for (let k = 0; k < len / 2; k++) {
        const a = i + k
        const b = a + len / 2
        const tr = re[b] * cr - im[b] * ci
        const ti = re[b] * ci + im[b] * cr
        re[b] = re[a] - tr
        im[b] = im[a] - ti
        re[a] += tr
        im[a] += ti
        const next = cr * wr - ci * wi
        ci = cr * wi + ci * wr
        cr = next
      }
    }
  }
}

/** The onset envelope of `samples`: the positive spectral flux of the log magnitude, one value every STEP seconds. */
export function onsetEnvelope(audio) {
  const samples = new Float32Array(PAD + audio.length)
  samples.set(audio, PAD)
  const frames = Math.max(0, Math.floor((samples.length - WINDOW) / HOP))
  const envelope = new Float32Array(frames)
  const hann = Float32Array.from({ length: WINDOW }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WINDOW))
  const bins = WINDOW / 2
  let last = new Float32Array(bins)
  const re = new Float64Array(WINDOW)
  const im = new Float64Array(WINDOW)
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < WINDOW; i++) {
      re[i] = samples[f * HOP + i] * hann[i]
      im[i] = 0
    }
    fft(re, im)
    const now = new Float32Array(bins)
    let flux = 0
    for (let k = 1; k < bins; k++) {
      now[k] = Math.log1p(100 * Math.hypot(re[k], im[k]))
      const rise = now[k] - last[k]
      if (rise > 0) flux += rise
    }
    envelope[f] = flux
    last = now
  }
  // Take away the local mean (about a second), so that only the onsets stand out.
  const half = Math.round(0.5 / STEP)
  const out = new Float32Array(frames)
  let sum = 0
  for (let i = 0; i < Math.min(frames, half); i++) sum += envelope[i]
  for (let i = 0; i < frames; i++) {
    if (i + half < frames) sum += envelope[i + half]
    if (i - half - 1 >= 0) sum -= envelope[i - half - 1]
    const count = Math.min(frames, i + half + 1) - Math.max(0, i - half)
    out[i] = Math.max(0, envelope[i] - sum / count)
  }
  return out
}

/** The envelope at a time in seconds, interpolated. */
function at(envelope, seconds) {
  const x = (seconds - ORIGIN) / STEP
  const i = Math.floor(x)
  if (i < 0 || i + 1 >= envelope.length) return 0
  return envelope[i] + (envelope[i + 1] - envelope[i]) * (x - i)
}

/**
 * The tempo and phase that line the beats up best with the onsets: for every tempo from `low` to `high` BPM and every
 * phase, the mean of the envelope on its beats. Returns `{ bpm, phase }`, the phase in seconds within a beat.
 */
export function findTempo(envelope, { low = 114, high = 126 } = {}) {
  const length = envelope.length * STEP + ORIGIN
  const score = (bpm, phase) => {
    const beat = 60 / bpm
    let sum = 0
    let count = 0
    for (let t = phase; t < length; t += beat, count++) sum += at(envelope, t)
    return sum / Math.max(1, count)
  }
  const search = (from, to, step, phaseStep) => {
    let best = { bpm: from, phase: 0, score: -1 }
    for (let bpm = from; bpm <= to + 1e-9; bpm += step) {
      for (let phase = 0; phase < 60 / bpm; phase += phaseStep) {
        const s = score(bpm, phase)
        if (s > best.score) best = { bpm, phase, score: s }
      }
    }
    return best
  }
  const coarse = search(low, high, 0.05, 0.01)
  const fine = search(coarse.bpm - 0.05, coarse.bpm + 0.05, 0.002, 0.002)
  return { bpm: Number(fine.bpm.toFixed(3)), phase: Number(fine.phase.toFixed(3)) }
}

/** The strongest onset within `window` seconds of `time`, as its offset from `time` (null when there is none). */
export function onsetNear(envelope, time, window = 0.1) {
  const from = Math.max(1, Math.floor((time - ORIGIN - window) / STEP))
  const to = Math.min(envelope.length - 2, Math.ceil((time - ORIGIN + window) / STEP))
  let best = -1
  for (let i = from; i <= to; i++) if (best < 0 || envelope[i] > envelope[best]) best = i
  if (best < 0 || envelope[best] <= 0) return null
  // A parabola through the peak and its neighbours puts it between two steps.
  const [a, b, c] = [envelope[best - 1], envelope[best], envelope[best + 1]]
  const shift = a - 2 * b + c === 0 ? 0 : (0.5 * (a - c)) / (a - 2 * b + c)
  return (best + shift) * STEP + ORIGIN - time
}

/** The onsets near the bar lines `bars` (counted from 1) of a grid at `bpm` with bar 1 at `offset`, in seconds. */
export function barOffsets(envelope, { bpm, offset = 0, bars }) {
  const bar = (4 * 60) / bpm
  return bars.map((n) => ({ bar: n, time: offset + (n - 1) * bar, error: onsetNear(envelope, offset + (n - 1) * bar) }))
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { bpm: { type: 'string' }, offset: { type: 'string', default: '0' }, bars: { type: 'string' } },
  })
  if (positionals.length !== 1) {
    console.error('usage: beat-grid.mjs <file> [--bpm 120] [--offset 0] [--bars 1,32,100]')
    process.exit(2)
  }
  const envelope = onsetEnvelope(await decode(positionals[0]))
  if (!values.bpm) {
    const { bpm, phase } = findTempo(envelope)
    console.log(`tempo ${bpm} BPM, beats at ${phase} s + n × ${(60 / bpm).toFixed(4)} s`)
  } else {
    const bars = (values.bars ?? '1,32,100').split(',').map(Number)
    for (const { bar, time, error } of barOffsets(envelope, {
      bpm: Number(values.bpm),
      offset: Number(values.offset),
      bars,
    }))
      console.log(
        `bar ${bar} at ${time.toFixed(3)} s: ${error === null ? 'no onset' : `${(error * 1000).toFixed(1)} ms`}`,
      )
  }
}
