/*
 * Renders the demo video frame by frame: npm run demo:render -- [options]. README.md has the options and how it works.
 */
import { accessSync, constants, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { mixAudio } from './audio.mjs'
import { encode } from './encode.mjs'
import { RenderError } from './errors.mjs'
import { openFilm } from './film.mjs'
import { serve } from './serve.mjs'

const ROOT = path.resolve(import.meta.dirname, '../..')
const DIST = path.join(ROOT, 'dist-demo')

function readOptions() {
  const string = { type: 'string' }
  let values
  try {
    values = parseArgs({
      options: {
        cut: { type: 'string', default: 'long' },
        scene: string,
        from: string,
        to: string,
        fps: { type: 'string', default: '30' },
        scale: { type: 'string', default: '1' },
        out: string,
        'no-build': { type: 'boolean', default: false },
        'frames-dir': string,
        poster: string,
        chapters: { type: 'boolean', default: false },
        'no-audio': { type: 'boolean', default: false },
        'no-music': { type: 'boolean', default: false },
        music: { type: 'boolean', default: false },
        'require-music': { type: 'boolean', default: false },
        'audio-only': { type: 'boolean', default: false },
        'audio-dir': string,
        probe: string,
      },
    }).values
  } catch (error) {
    throw new RenderError(error.message)
  }
  const number = (name, { above }) => {
    if (values[name] === undefined) return undefined
    const value = Number(values[name])
    if (values[name].trim() === '' || !Number.isFinite(value) || value < 0 || (above && value === 0)) {
      throw new RenderError(`--${name} must be a number${above ? ' above 0' : ', 0 or more'}, not “${values[name]}”`)
    }
    return value
  }
  const { cut, scene, out, chapters } = values
  if (!['long', 'short', 'all'].includes(cut)) throw new RenderError(`--cut is long, short or all, not “${cut}”`)
  if (out && cut === 'all') throw new RenderError('--out names one video, but --cut all makes two')
  if (out && path.extname(out) !== '.mp4') throw new RenderError('--out must be an .mp4 file')
  if (values['no-audio'] && values['audio-only'])
    throw new RenderError('--no-audio and --audio-only exclude each other')
  if (values['no-music'] && (values.music || values['require-music'])) {
    throw new RenderError('--no-music leaves the music out, which --music and --require-music ask for')
  }
  if (values.probe && cut === 'all') throw new RenderError('--probe names one file, but --cut all makes two videos')
  return {
    cuts: cut === 'all' ? ['long', 'short'] : [cut],
    scene,
    from: number('from', {}),
    to: number('to', {}),
    fps: number('fps', { above: true }),
    scale: number('scale', { above: true }),
    out,
    build: !values['no-build'],
    framesDir: values['frames-dir'],
    poster: number('poster', {}),
    chapters,
    audio: !values['no-audio'],
    audioOnly: values['audio-only'],
    // A part of a cut has no music, unless it is asked for.
    music:
      values.music ||
      values['require-music'] ||
      (!values['no-music'] && !scene && values.from === undefined && values.to === undefined),
    requireMusic: values['require-music'],
    audioDir: path.resolve(values['audio-dir'] ?? path.join(ROOT, 'src/demo/audio')),
    probe: values.probe,
  }
}

/** How often `--probe` measures the whole page, in frames of the video. */
const PROBE_EVERY = 15

function findProgram(names) {
  for (const name of names) {
    // A name with a slash is a path already.
    const folders = name.includes('/') ? [''] : (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)
    for (const folder of folders) {
      const file = path.join(folder, name)
      try {
        accessSync(file, constants.X_OK)
        return file
      } catch {
        // Not here.
      }
    }
  }
  return null
}

function findChromium() {
  const wanted = process.env.CHROMIUM
  const found = findProgram(wanted ? [wanted] : ['chromium', 'chromium-browser', 'google-chrome'])
  if (found) return found
  throw new RenderError(
    wanted
      ? `$CHROMIUM is “${wanted}”, which isn't a program`
      : 'Chromium is missing: install chromium or google-chrome, or set $CHROMIUM to its path',
  )
}

function findFfmpeg() {
  const found = findProgram(['ffmpeg'])
  if (!found) throw new RenderError('ffmpeg is missing: install it, so that it is on PATH')
  return found
}

/** What has to be stopped or removed at the end, however it comes. The last one goes first. */
const cleanups = []
let failure = null
let reportFailure
const failed = new Promise((_, reject) => (reportFailure = reject))
failed.catch(() => {})

/** Stops the render from outside its own steps: an error in the page, Ctrl+C. The first reason counts. */
function fail(error) {
  failure ??= error
  reportFailure(failure)
}

async function cleanUpAtEnd(cleanup) {
  // Started while the render was being stopped
  if (failure) await cleanup()
  else cleanups.push(cleanup)
}

async function runCleanups() {
  while (cleanups.length > 0) {
    try {
      await cleanups.pop()()
    } catch (error) {
      console.error('Cleaning up failed:', error.message)
    }
  }
}

/** The least a chapter lasts on YouTube, in seconds. */
const CHAPTER = 10

/** Adds a scene to the chapters: to the last one while that is too short, or when it is too short itself. */
function mergeShort(chapters, scene) {
  const last = chapters.at(-1)
  const short = ({ start, end }) => end - start < CHAPTER
  if (!last || !(short(last) || short(scene))) return [...chapters, scene]
  return [...chapters.slice(0, -1), { ...last, end: scene.end }]
}

/** `m:ss`, as in a list of chapters. */
const clockTime = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

function outputFile({ out, scene, from, to }, cut, end) {
  if (out) return path.resolve(out)
  const isPart = from !== undefined || to !== undefined
  if (!scene && !isPart) return path.join(os.homedir(), 'Videos', `ultrakanban-demo-${cut}.mp4`)
  const name = [cut, scene, ...(isPart ? [from ?? 0, end] : [])].filter((part) => part !== undefined)
  return path.join(ROOT, 'out', `${name.join('-')}.mp4`)
}

/** Where a scene starts in its cut, in seconds; 0 for one that isn't in it, such as `_clock`. */
async function sceneStart(browser, origin, cut, scene) {
  const page = await browser.newPage()
  try {
    await page.goto(`${origin}/demo.html?${new URLSearchParams({ render: '1', cut })}`)
    const found = await page.evaluate((id) => {
      const { fps, scenes } = window.__demo
      const row = scenes.find((candidate) => candidate.id === id)
      return row ? row.startFrame / fps : 0
    }, scene)
    return found
  } finally {
    await page.close()
  }
}

async function addSound(out, options, cut) {
  if (!options.audio) return
  console.log(`${cut}: mixing the sound`)
  const result = await mixAudio(findFfmpeg(), {
    video: out,
    audioDir: options.audioDir,
    music: options.music,
    requireMusic: options.requireMusic,
    warn: (message) => console.warn(`${cut}: ${message}`),
  })
  if (!result.silent) {
    const { effects, music, measured } = result
    console.log(
      `${cut}: sound effects: ${effects}, music: ${music ? 'yes' : 'no'}, measured at ${measured.input_i} LUFS`,
    )
  }
}

async function renderCut(cut, options, { browser, ffmpeg, origin }) {
  const { scene, fps, scale, from = 0, poster } = options
  const film = await openFilm(browser, { origin, cut, scene, from, scale, fail })
  const filmSeconds = film.totalFrames / film.fps
  const to = Math.min(options.to ?? filmSeconds, filmSeconds)
  const total = Math.round((to - from) * fps)
  if (total <= 0) throw new RenderError(`Nothing to render from ${from} to ${to} s: it is ${filmSeconds} s long`)
  const posterFrame = poster === undefined ? -1 : Math.round((poster - from) * fps)
  if (poster !== undefined && (posterFrame < 0 || posterFrame >= total)) {
    throw new RenderError(`--poster ${poster} isn't in what is rendered, ${from} to ${to} s`)
  }

  const out = outputFile(options, cut, to)
  const besideOut = (extension) => out.replace(/\.mp4$/, extension)
  await mkdir(path.dirname(out), { recursive: true })
  const framesDir = options.framesDir && path.resolve(options.framesDir, options.cuts.length > 1 ? cut : '')
  if (framesDir) await mkdir(framesDir, { recursive: true })

  // The page can only start at the start of a scene, so the frames before `from` are played without taking pictures.
  const opened = film.scenes.findLast(({ startFrame }) => startFrame / film.fps <= from) ?? film.scenes[0]
  const skipped = Math.round((from - opened.startFrame / film.fps) * fps)
  for (let i = 0; i < skipped; i++) await film.step((i * 1000) / fps)
  await film.step((skipped * 1000) / fps)

  // After a pause, Chromium can hand out an old picture.
  for (let i = 0; i < 3; i++) await film.screenshot()

  // The scenes and their frames in the video, for `--probe`.
  const toVideo = (filmFrame) => Math.round((filmFrame / film.fps - from) * fps)
  const scenes = film.scenes.map(({ id, startFrame, frames }) => ({
    id,
    startFrame: toVideo(startFrame),
    frames: toVideo(startFrame + frames) - toVideo(startFrame),
  }))
  const lastFrames = new Set(scenes.map(({ startFrame, frames }) => startFrame + frames - 1))
  const probes = []

  const encoder = encode(ffmpeg, { out, fps, width: film.width, height: film.height })
  await cleanUpAtEnd(encoder.stop)
  for (let i = 0; i < total; i++) {
    if (i > 0) await film.step(((skipped + i) * 1000) / fps)
    const png = await film.screenshot()
    await encoder.write(png)
    if (framesDir) await writeFile(path.join(framesDir, `${String(i).padStart(5, '0')}.png`), png)
    if (i === posterFrame) await writeFile(besideOut('.png'), png)
    // After the picture, and only reading the page: what is measured is what the video shows.
    if (options.probe) {
      const full = i % PROBE_EVERY === 0 || lastFrames.has(i) || i === total - 1
      probes.push({ frame: i, full, ...(await film.probe(full)) })
    }
    if (Math.floor((i + 1) / fps) > Math.floor(i / fps) || i === total - 1) {
      console.log(`${cut}: ${clockTime((i + 1) / fps)} of ${clockTime(total / fps)}`)
    }
  }

  const cues = (await film.cues())
    .map((cue) => ({ ...cue, frame: Math.round((cue.frame / film.fps - from) * fps) }))
    .filter(({ frame }) => frame >= 0 && frame < total)
  // An error may still be on its way from the page, which has answered since.
  if (failure) throw failure
  await encoder.finish()
  // Where the video starts in the cut, for the music.
  const start = (scene ? await sceneStart(browser, origin, cut, scene) : 0) + from
  await writeFile(besideOut('.cues.json'), `${JSON.stringify({ fps, frames: total, cut, start, cues }, null, 2)}\n`)
  if (options.probe) {
    const { width, height } = film
    const visible = scenes.filter(({ startFrame, frames }) => startFrame + frames > 0 && startFrame < total)
    const probe = { fps, frames: total, cut, width, height, scenes: visible, probes }
    await writeFile(path.resolve(options.probe), JSON.stringify(probe))
  }
  if (options.chapters) {
    const lines = film.scenes
      .map(({ title, startFrame, frames }) => ({
        title,
        start: startFrame / film.fps - from,
        end: (startFrame + frames) / film.fps - from,
      }))
      .filter(({ start, end }) => end > 0 && start < to - from)
      .reduce(mergeShort, [])
      .map(({ title, start }) => `${clockTime(Math.max(0, start))} ${title}\n`)
    await writeFile(besideOut('.txt'), lines.join(''))
  }
  await film.close()
  await addSound(out, options, cut)
  return out
}

/** Mixes the sound again, from videos that are there with their `.cues.json`. */
async function audioOnly(options) {
  const files = []
  for (const cut of options.cuts) {
    if (!options.out && options.from !== undefined && options.to === undefined) {
      throw new RenderError('With --audio-only, a part from --from on needs --to or --out to find its video')
    }
    const out = outputFile(options, cut, options.to)
    if (!existsSync(out)) throw new RenderError(`There is no video ${out} to mix the sound of`)
    await addSound(out, { ...options, audio: true }, cut)
    files.push(out)
  }
  return files
}

async function main() {
  const options = readOptions()
  if (options.audioOnly) return audioOnly(options)
  const executablePath = findChromium()
  const ffmpeg = findFfmpeg()

  if (options.build) {
    console.log('Building the demo page')
    await build({ root: ROOT, configFile: path.join(ROOT, 'vite.demo.config.ts'), logLevel: 'warn' })
  } else if (!existsSync(path.join(DIST, 'demo.html'))) {
    throw new RenderError('There is no dist-demo yet: run it without --no-build')
  }
  const server = await serve(DIST)
  await cleanUpAtEnd(server.close)

  // Chromium puts a socket in its temporary folder, and stops when the path is too long for one.
  const temporary = mkdtempSync('/tmp/uk-demo-')
  await cleanUpAtEnd(() => rmSync(temporary, { recursive: true, force: true }))
  process.env.TMPDIR = temporary
  const browser = await chromium.launch({
    executablePath,
    // This script stops it itself, after the rest.
    handleSIGINT: false,
    handleSIGTERM: false,
    handleSIGHUP: false,
    args: [
      // Draw as soon as there is something to draw, instead of 60 times a second.
      '--disable-frame-rate-limit',
      '--disable-gpu-vsync',
      // Draw a picture with its frame, not some frames later.
      '--disable-checker-imaging',
      // Text looks the same on every screen: no coloured edges, no snapping to its pixels.
      '--disable-lcd-text',
      '--font-render-hinting=none',
    ],
  })
  await cleanUpAtEnd(() => browser.close())
  browser.on('disconnected', () => fail(new RenderError('Chromium stopped')))

  const files = []
  for (const cut of options.cuts) {
    files.push(await renderCut(cut, options, { browser, ffmpeg, origin: server.origin }))
  }
  return files
}

for (const [signal, number] of Object.entries({ SIGINT: 2, SIGTERM: 15, SIGHUP: 1 })) {
  process.on(signal, () => fail(Object.assign(new RenderError(`Stopped by ${signal}`), { exitCode: 128 + number })))
}

let exitCode = 0
try {
  const files = await Promise.race([main(), failed])
  await runCleanups()
  for (const file of files) console.log(file)
} catch (error) {
  // Errors of a page or browser that is being stopped come after the reason for it.
  failure ??= error
  console.error(failure instanceof RenderError ? failure.message : (failure.stack ?? failure))
  exitCode = failure.exitCode ?? 1
  await runCleanups()
}
process.exit(exitCode)
