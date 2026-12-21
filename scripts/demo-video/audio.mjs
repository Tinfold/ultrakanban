/*
 * Gives a rendered video its sound: the effects from its cues, the music under them, at the loudness the platforms
 * expect. README.md has the manifests and the mix.
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { RenderError } from './errors.mjs'

export const RATE = 48_000
const CHANNELS = 2
/**
 * Integrated loudness in LUFS, true peak in dBTP and loudness range in LU of the result. The peak is aimed half a dB
 * under the −1.5 dBTP the result must keep to, because the AAC encoder overshoots it by a few hundredths.
 */
const TARGET = { i: -14, tp: -2, lra: 20 }
const FADE_IN = 0.05
const FADE_OUT = 1.5

/** Runs ffmpeg and resolves with its stdout (as a Buffer) and stderr. */
function run(ffmpeg, args, what) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, ['-hide_banner', '-nostdin', ...args], { stdio: ['ignore', 'pipe', 'pipe'] })
    const out = []
    let errors = ''
    child.stdout.on('data', (data) => out.push(data))
    child.stderr.on('data', (data) => (errors += data))
    child.once('error', (error) => reject(new RenderError(`ffmpeg failed ${what}: ${error.message}`)))
    child.once('close', (code, signal) => {
      if (code === 0) return resolve({ stdout: Buffer.concat(out), stderr: errors })
      const last = errors.trim().split('\n').slice(-5).join('\n')
      reject(new RenderError(`ffmpeg failed ${what}: ${last || `stopped by ${signal ?? code}`}`))
    })
  })
}

/** Leaves the video without sound, in case an earlier mix gave it some. */
async function dropSound(ffmpeg, video) {
  const part = `${video}.part`
  await run(
    ffmpeg,
    ['-loglevel', 'error', '-y', '-i', video, '-map', '0:v:0', '-c:v', 'copy', '-f', 'mp4', part],
    'to drop the sound',
  )
  await rename(part, video)
  return { silent: true }
}

async function readJson(file) {
  if (!existsSync(file)) return null
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch (error) {
    throw new RenderError(`${file} isn't valid JSON: ${error.message}`)
  }
}

/** A sound file as 48 kHz stereo float samples, interleaved. */
async function decode(ffmpeg, file) {
  const args = ['-loglevel', 'error', '-i', file, '-map', '0:a:0', '-ac', String(CHANNELS), '-ar', String(RATE)]
  const { stdout } = await run(ffmpeg, [...args, '-f', 'f32le', '-'], `to read ${file}`)
  // A copy, so that the samples are aligned for a Float32Array.
  return new Float32Array(new Uint8Array(stdout).buffer)
}

/**
 * Adds every cue's sound into one buffer as long as the video. Each sound is decoded once; one that has no file is
 * skipped, with a warning per id.
 */
async function mixEffects(ffmpeg, { cues, fps, samples, audioDir, warn }) {
  const buffer = new Float32Array(samples * CHANNELS)
  const manifestFile = path.join(audioDir, 'sfx.json')
  const manifest = await readJson(manifestFile)
  if (!manifest) {
    if (cues.length > 0) warn(`There is no ${manifestFile}: the video has no sound effects`)
    return { buffer, count: 0 }
  }
  const sounds = new Map()
  let count = 0
  for (const cue of cues) {
    if (!sounds.has(cue.id)) {
      const entry = manifest[cue.id]
      const file = entry?.file && path.resolve(audioDir, entry.file)
      if (!file || !existsSync(file)) {
        warn(
          `The sound “${cue.id}” has no file${file ? ` (${file} is missing)` : ` in ${manifestFile}`}: its cues are left out`,
        )
        sounds.set(cue.id, null)
      } else {
        sounds.set(cue.id, { samples: await decode(ffmpeg, file), gain: entry.gain ?? 1 })
      }
    }
    const sound = sounds.get(cue.id)
    if (!sound) continue
    const gain = cue.gain * sound.gain
    const start = Math.round((cue.frame / fps) * RATE) * CHANNELS
    const end = Math.min(buffer.length, start + sound.samples.length)
    for (let i = start; i < end; i++) buffer[i] += sound.samples[i - start] * gain
    count++
  }
  return { buffer, count }
}

/** The music's manifest and file, or null with the reason. */
async function findMusic(audioDir) {
  const manifestFile = path.join(audioDir, 'music.json')
  const manifest = await readJson(manifestFile)
  if (!manifest) return { problem: `there is no ${manifestFile}` }
  if (!manifest.file) return { problem: `${manifestFile} names no file` }
  const file = path.resolve(audioDir, manifest.file)
  if (!existsSync(file)) return { problem: `${file} is missing` }
  return { manifest, file }
}

/**
 * Mixes the sound of `video` from its `.cues.json` and muxes it in, leaving the video stream as it is.
 *
 * - `music`: whether to put the music under the effects
 * - `requireMusic`: stop when the music is missing, instead of warning
 *
 * The music begins at `start[cut]` of its manifest plus `start` of the cues, where the video begins in the cut.
 */
export async function mixAudio(ffmpeg, { video, audioDir, music: withMusic, requireMusic, warn = console.warn }) {
  const cuesFile = video.replace(/\.mp4$/, '.cues.json')
  const info = await readJson(cuesFile)
  if (!info) throw new RenderError(`There is no ${cuesFile} beside the video`)
  if (!existsSync(video)) throw new RenderError(`There is no video ${video}`)
  const { fps, frames, cut, start = 0, cues } = info
  const duration = frames / fps
  const samples = Math.round(duration * RATE)

  let music = null
  if (withMusic) {
    const found = await findMusic(audioDir)
    if (found.problem) {
      if (requireMusic) throw new RenderError(`The music is required, but ${found.problem}`)
      warn(`No music: ${found.problem}. The video has the sound effects only.`)
    } else {
      const offset = Number(found.manifest.start?.[cut] ?? 0) + start
      music = { file: found.file, offset, gain: found.manifest.gain ?? 1 }
    }
  }

  const effects = await mixEffects(ffmpeg, { cues, fps, samples, audioDir, warn })
  if (effects.count === 0 && !music) {
    warn('Nothing to mix: the video stays silent')
    return dropSound(ffmpeg, video)
  }

  const temporary = await mkdtemp(path.join(os.tmpdir(), 'uk-demo-audio-'))
  try {
    const raw = path.join(temporary, 'effects.f32')
    await writeFile(raw, new Uint8Array(effects.buffer.buffer))
    const inputs = ['-f', 'f32le', '-ar', String(RATE), '-ac', String(CHANNELS), '-i', raw]
    const format = `aformat=sample_fmts=fltp:sample_rates=${RATE}:channel_layouts=stereo`
    /** The filters up to the loudness, with the effects as input `first` and the music as the one after it. */
    const graph = (first) => {
      let text = `[${first}:a]${format}[fx];`
      if (music) {
        const fadeOut = Math.max(0, duration - FADE_OUT)
        text +=
          `[${first + 1}:a:0]aresample=${RATE},${format},` +
          `atrim=start=${music.offset}:duration=${duration},asetpts=PTS-STARTPTS,volume=${music.gain},` +
          `afade=t=in:d=${FADE_IN},afade=t=out:st=${fadeOut}:d=${Math.min(FADE_OUT, duration)}[music];` +
          '[fx][music]amix=inputs=2:duration=first:normalize=0[mix];'
      } else {
        text += '[fx]anull[mix];'
      }
      // As long as the video, to the sample.
      return `${text}[mix]apad=whole_len=${samples},atrim=end_sample=${samples}`
    }
    if (music) inputs.push('-i', music.file)
    const loudnorm = `loudnorm=I=${TARGET.i}:TP=${TARGET.tp}:LRA=${TARGET.lra}`

    // Pass 1: measure.
    const { stderr } = await run(
      ffmpeg,
      [...inputs, '-filter_complex', `${graph(0)},${loudnorm}:print_format=json`, '-f', 'null', '-'],
      'to measure the loudness',
    )
    const json = stderr.slice(stderr.lastIndexOf('{'), stderr.lastIndexOf('}') + 1)
    let measured
    try {
      measured = JSON.parse(json)
    } catch {
      throw new RenderError(
        `ffmpeg's loudness measurement can't be read:\n${stderr.trim().split('\n').slice(-12).join('\n')}`,
      )
    }
    if (!Number.isFinite(Number(measured.input_i))) {
      warn('The sound is too quiet to measure: the video stays silent')
      return dropSound(ffmpeg, video)
    }

    // Pass 2: apply the measured values, the same on every run. Where the gain to the target loudness would take the
    // peak over its own target (a few loud effects in a short part, without music), loudnorm leaves its linear mode
    // for a dynamic one that lets that peak through: the gain then stops at the peak's target, and the part is quieter.
    const headroom = TARGET.tp - Number(measured.input_tp)
    const apply =
      TARGET.i - Number(measured.input_i) > headroom
        ? `volume=${headroom.toFixed(2)}dB,aresample=${RATE}`
        : `${loudnorm}:measured_I=${measured.input_i}:measured_TP=${measured.input_tp}:measured_LRA=${measured.input_lra}` +
          `:measured_thresh=${measured.input_thresh}:offset=${measured.target_offset}:linear=true,aresample=${RATE}`
    const part = `${video}.part`
    await run(
      ffmpeg,
      [
        ...['-loglevel', 'error', '-y', '-i', video, ...inputs],
        ...['-filter_complex', `${graph(1)},${apply}[out]`],
        ...['-map', '0:v:0', '-map', '[out]', '-c:v', 'copy'],
        ...['-c:a', 'aac', '-b:a', '192k', '-ar', String(RATE), '-ac', String(CHANNELS)],
        ...['-fflags', '+bitexact', '-flags:a', '+bitexact'],
        ...['-movflags', '+faststart', '-f', 'mp4', part],
      ],
      'to mux the sound',
    )
    await rename(part, video)
    return { silent: false, effects: effects.count, music: !!music, measured }
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}
