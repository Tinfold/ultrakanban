/*
 * Renders the demo video, measures what can be measured and lays out what has to be looked at:
 * npm run demo:check -- --cut <long|short|all> [--scene <id>] [--twice] [--strip [<s>]]. README.md has the rules.
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { CUTS, FPS } from '../../src/demo/config.ts'
import { STORYBOARD } from '../../src/demo/storyboard.ts'

const ROOT = path.resolve(import.meta.dirname, '../..')
const OUT = path.join(ROOT, 'out')
const RENDER = path.join(import.meta.dirname, 'render.mjs')
/** Once one of them exists, the render mixes sound, and the video has to have it. */
const SOUND_FILES = ['src/demo/audio/sfx.json', 'src/demo/audio/music.json'].map((file) => path.join(ROOT, file))
/** The last scene of the film, which ends standing still on purpose. */
const LAST_SCENE = '21-outro'

/** Kit elements with text, which have to stay in the safe area. */
const TEXT_KINDS = new Set(['caption', 'title-card', 'callout', 'chips', 'stamp', 'logo', 'phone-notification'])
const LIMITS = {
  long: { caption: 40, panel: 22, parked: 45, sheetSeconds: 2, tile: 640, overviewTile: 192, stripColumns: 4 },
  short: { caption: 48, panel: 26, parked: 20, sheetSeconds: 1, tile: 360, overviewTile: 108, stripColumns: 6 },
}
const SHEET_TILES = 20
const STRIP_FRAMES = 12
/** A change of the camera's scale that counts as a zoom, and how long the long cut may go without one, in frames. */
const ZOOM = 1.15
const ZOOM_EVERY = 5 * FPS
/** A change of the scale from one frame to the next that is a move, not a push: five times that of a push over a shot of 5 s, so that an eased move counts from its first frame. */
const MOVING = 0.001

class CheckError extends Error {}

/** How long a text has to stay up to be read: `readFrames` in src/demo/stage/motion.ts. */
const readFrames = (text) => 15 + 9 * text.replaceAll('*', '').split(/\s+/).filter(Boolean).length

function readOptions() {
  // `--strip` may come without its time.
  const args = process.argv.slice(2)
  const strip = args.indexOf('--strip')
  if (strip !== -1 && (strip === args.length - 1 || args[strip + 1].startsWith('--'))) args[strip] = '--strip='
  let values
  try {
    values = parseArgs({
      args,
      options: {
        cut: { type: 'string', default: 'long' },
        scene: { type: 'string' },
        twice: { type: 'boolean', default: false },
        strip: { type: 'string' },
        'no-build': { type: 'boolean', default: false },
      },
    }).values
  } catch (error) {
    throw new CheckError(error.message)
  }
  const { cut, scene, twice } = values
  if (!['long', 'short', 'all'].includes(cut)) throw new CheckError(`--cut is long, short or all, not “${cut}”`)
  let stripAt
  if (values.strip !== undefined && values.strip !== '') {
    stripAt = Number(values.strip)
    if (!Number.isFinite(stripAt) || stripAt < 0) throw new CheckError(`--strip takes seconds, not “${values.strip}”`)
  }
  if (scene && !scene.startsWith('_') && !STORYBOARD.some(({ id }) => id === scene)) {
    throw new CheckError(`There is no scene “${scene}” in the storyboard`)
  }
  if (scene?.startsWith('_') && !['long', 'short'].some((file) => existsSync(sceneFile(scene, file)))) {
    throw new CheckError(`There is no scene “${scene}”: src/demo/scenes/${scene} has no long.tsx or short.tsx`)
  }
  return {
    cuts: cut === 'all' ? ['long', 'short'] : [cut],
    scene,
    twice,
    strip: values.strip !== undefined,
    stripAt,
    build: !values['no-build'],
  }
}

const sceneFile = (id, file) => path.join(ROOT, 'src/demo/scenes', id, `${file}.tsx`)

/** Runs a program; with `capture`, its output comes back instead of going to the terminal. */
function run(program, args, { capture = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit' })
    let stdout = ''
    let stderr = ''
    child.stdout?.on('data', (data) => (stdout += data))
    child.stderr?.on('data', (data) => (stderr += data))
    child.once('error', (error) => reject(new CheckError(`${program} couldn't start: ${error.message}`)))
    child.once('close', (code) => resolve({ code, stdout, stderr }))
  })
}

async function ffmpeg(args) {
  const { code, stderr } = await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], {
    capture: true,
  })
  if (code !== 0) throw new CheckError(`ffmpeg failed: ${stderr.trim()}`)
}

/** Renders through render.mjs, keeping the frames and probing the page, and reads what it wrote. */
async function render(cut, scene, file, { build }) {
  const framesDir = `${file}.frames`
  await rm(framesDir, { recursive: true, force: true })
  const args = [
    RENDER,
    '--cut',
    cut,
    '--out',
    `${file}.mp4`,
    '--frames-dir',
    framesDir,
    '--probe',
    `${file}.probe.json`,
  ]
  if (scene) args.push('--scene', scene)
  if (!build) args.push('--no-build')
  const { code } = await run(process.execPath, args)
  if (code !== 0) throw new CheckError(`The render of the ${cut} cut failed`)
  const names = (await readdir(framesDir)).filter((name) => name.endsWith('.png')).sort()
  const hashes = []
  for (const name of names)
    hashes.push(
      createHash('sha1')
        .update(await readFile(path.join(framesDir, name)))
        .digest('hex'),
    )
  return {
    mp4: `${file}.mp4`,
    framesDir,
    frameFile: (frame) => path.join(framesDir, names[frame]),
    hashes,
    probe: JSON.parse(await readFile(`${file}.probe.json`, 'utf8')),
    cues: JSON.parse(await readFile(`${file}.cues.json`, 'utf8')).cues,
  }
}

/** Where a frame of the render is: its scene and the time in it, and in the cut when the whole cut is rendered. */
function placer(probe, wholeCut) {
  return (frame) => {
    const scene = probe.scenes.findLast(({ startFrame }) => startFrame <= frame) ?? probe.scenes[0]
    const time = `${((frame - scene.startFrame) / probe.fps).toFixed(2)} s`
    return wholeCut ? `${scene.id} ${time} (${clockTime(frame / probe.fps)})` : `${scene.id} ${time}`
  }
}

const clockTime = (seconds) =>
  `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(2).padStart(5, '0')}`.replace(/\.00$/, '')

/**
 * Findings of the same thing on frames close together become one: `{ key, frame, message }` in, lines with their
 * times out.
 */
function group(items, place, gap) {
  const runs = []
  const open = new Map()
  for (const item of [...items].sort((a, b) => a.frame - b.frame)) {
    const last = open.get(item.key)
    if (last && item.frame - last.to <= gap) {
      last.to = item.frame
      continue
    }
    const runOf = { ...item, to: item.frame }
    open.set(item.key, runOf)
    runs.push(runOf)
  }
  return runs.map(({ frame, to, message }) => {
    const when = frame === to ? `at ${place(frame)}` : `from ${place(frame)} to ${place(to)}`
    return `${message}, ${when}`
  })
}

const quote = (text) => `“${text.length > 48 ? `${text.slice(0, 47)}…` : text}”`
const result = (rule, name, status, summary, findings = []) => ({ rule, name, status, summary, findings })

async function probeVideo(mp4) {
  const { code, stdout, stderr } = await run(
    'ffprobe',
    ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', mp4],
    { capture: true },
  )
  if (code !== 0) throw new CheckError(`ffprobe failed: ${stderr.trim()}`)
  return JSON.parse(stdout)
}

function formatRule(cut, info, expectedFrames) {
  const findings = []
  const video = info.streams.find(({ codec_type }) => codec_type === 'video')
  const audio = info.streams.find(({ codec_type }) => codec_type === 'audio')
  const { width, height } = CUTS[cut]
  if (!video) return result(1, 'Format', 'fail', 'the file has no video stream')
  if (video.width !== width || video.height !== height) {
    findings.push(`it is ${video.width}×${video.height}, and the ${cut} cut is ${width}×${height}`)
  }
  const [num, den] = video.r_frame_rate.split('/').map(Number)
  if (num / den !== FPS) findings.push(`it has ${video.r_frame_rate} frames a second, not ${FPS}`)
  if (video.codec_name !== 'h264') findings.push(`its video is ${video.codec_name}, not H.264`)
  if (video.pix_fmt !== 'yuv420p') findings.push(`its pixels are ${video.pix_fmt}, not yuv420p`)
  const frames = Number(video.nb_frames)
  if (frames !== expectedFrames) {
    findings.push(`it has ${frames} frames (${frames / FPS} s), and the storyboard has ${expectedFrames / FPS} s`)
  }
  const soundExpected = SOUND_FILES.some((file) => existsSync(file))
  let sound = 'silent: there are no sound files yet'
  if (audio) {
    sound = `${audio.codec_name}, ${audio.sample_rate} Hz, ${audio.channels} channels`
    if (audio.codec_name !== 'aac') findings.push(`its audio is ${audio.codec_name}, not AAC`)
    if (Number(audio.sample_rate) !== 48000) findings.push(`its audio has ${audio.sample_rate} Hz, not 48000`)
    if (audio.channels !== 2) findings.push(`its audio has ${audio.channels} channels, not 2`)
  } else if (soundExpected) {
    findings.push('it has no audio stream, and the sound files exist')
  }
  const summary = `${video.width}×${video.height}, ${num / den} fps, ${video.codec_name}, ${video.pix_fmt}, ${frames / FPS} s; ${sound}`
  return result(1, 'Format', findings.length ? 'fail' : 'pass', summary, findings)
}

function placeholderRule(probes, place) {
  const shown = probes.filter(({ full, placeholder }) => full && placeholder)
  const findings = group(
    shown.map(({ frame }) => ({ key: 'placeholder', frame, message: 'a placeholder shows' })),
    place,
    15,
  )
  const summary = shown.length ? `on ${shown.length} probed frames` : 'none on any probed frame'
  return result(2, 'No placeholder', shown.length ? 'fail' : 'pass', summary, findings)
}

function safeAreaRule(cut, probes, place) {
  const { width, height, safe } = CUTS[cut]
  const area = { left: safe.left, top: safe.top, right: width - safe.right, bottom: height - safe.bottom }
  const items = []
  for (const { frame, full, kit } of probes) {
    if (!full) continue
    for (const { kind, opacity, rect, text } of kit) {
      if (!TEXT_KINDS.has(kind) || opacity <= 0.5) continue
      const over = {
        left: area.left - rect.x,
        top: area.top - rect.y,
        right: rect.x + rect.width - area.right,
        bottom: rect.y + rect.height - area.bottom,
      }
      // Half a pixel for rounding.
      const sides = Object.entries(over).filter(([, px]) => px > 0.5)
      if (!sides.length) continue
      const by = sides.map(([side, px]) => `${Math.round(px)} px ${side}`).join(', ')
      items.push({ key: `${kind}:${text}`, frame, message: `${kind} ${quote(text)} is out of it by ${by}` })
    }
  }
  const findings = group(items, place, 15)
  return result(3, 'Safe area', findings.length ? 'fail' : 'pass', findings.length ? '' : 'all text inside', findings)
}

function typeSizeRule(cut, probes, place) {
  const limits = LIMITS[cut]
  const least = { caption: limits.caption, callout: limits.panel, chips: limits.panel }
  const items = []
  let smallest = {}
  for (const { frame, full, kit } of probes) {
    if (!full) continue
    for (const { kind, opacity, fontSize, text } of kit) {
      if (!(kind in least) || opacity <= 0.5 || fontSize === null) continue
      smallest[kind] = Math.min(smallest[kind] ?? Infinity, fontSize)
      if (fontSize >= least[kind] - 0.01) continue
      items.push({
        key: `${kind}:${text}`,
        frame,
        message: `${kind} ${quote(text)} is in ${fontSize} px type, under ${least[kind]} px`,
      })
    }
  }
  const findings = group(items, place, 15)
  const seen = Object.entries(smallest).map(([kind, px]) => `${kind} ${px} px`)
  const summary = `smallest: ${seen.join(', ') || 'no captions, callouts or chips'}`
  return result(4, 'Type sizes', findings.length ? 'fail' : 'pass', summary, findings)
}

function parkedRule(cut, hashes, probe, place) {
  const limit = LIMITS[cut].parked
  const findings = []
  let longest = 0
  const last = probe.scenes.at(-1)
  for (let start = 0; start < hashes.length;) {
    let end = start
    while (end + 1 < hashes.length && hashes[end + 1] === hashes[start]) end++
    const length = end - start + 1
    const isOutroEnd = end === hashes.length - 1 && last.id === LAST_SCENE
    if (!isOutroEnd) longest = Math.max(longest, length)
    if (length > limit && !isOutroEnd) {
      findings.push(`${length} identical frames from ${place(start)} to ${place(end)}`)
    }
    start = end + 1
  }
  const summary = `the longest still run is ${longest} frames (at most ${limit})`
  return result(5, 'Never parked', findings.length ? 'fail' : 'pass', summary, findings)
}

function cleanCutRule(probe, place) {
  const byFrame = new Map(probe.probes.map((entry) => [entry.frame, entry]))
  const findings = []
  for (const { id, startFrame, frames } of probe.scenes) {
    const last = byFrame.get(startFrame + frames - 1)
    if (!last?.full) continue
    for (const { kind, opacity, text } of last.kit) {
      if (opacity <= 0.05 || opacity >= 0.95) continue
      const what = text ? `${kind} ${quote(text)}` : kind
      findings.push(
        `${what} is at an opacity of ${opacity} on the last frame of ${id}, ${place(startFrame + frames - 1)}`,
      )
    }
  }
  const summary = findings.length ? '' : `nothing half-way on the last frame of ${probe.scenes.length} scenes`
  return result(6, 'Clean cuts', findings.length ? 'fail' : 'pass', summary, findings)
}

/** Integrated loudness and true peak of the video's audio, with ffmpeg's EBU R128 meter. */
async function loudness(mp4) {
  const args = ['-hide_banner', '-nostats', '-i', mp4, '-map', '0:a', '-af', 'ebur128=peak=true', '-f', 'null', '-']
  const { code, stderr } = await run('ffmpeg', args, { capture: true })
  if (code !== 0) throw new CheckError(`ffmpeg couldn't measure the loudness: ${stderr.trim().split('\n').at(-1)}`)
  const summary = stderr.slice(stderr.lastIndexOf('Summary:'))
  const lufs = Number(/I:\s+(-?[\d.]+|-inf) LUFS/.exec(summary)?.[1])
  const peak = Number(/True peak:\s+Peak:\s+(-?[\d.]+|-inf) dBFS/.exec(summary)?.[1])
  return { lufs, peak }
}

async function soundRule(cues, hasAudio, mp4, wholeCut, place) {
  const findings = []
  const frames = cues.map(({ frame }) => frame).sort((a, b) => a - b)
  for (let i = 0; i + 3 < frames.length; i++) {
    if (frames[i + 3] - frames[i] < FPS && (i === 0 || frames[i + 2] - frames[i - 1] >= FPS)) {
      const within = frames.filter((frame) => frame >= frames[i] && frame < frames[i] + FPS).length
      findings.push(`${within} cues within 30 frames from ${place(frames[i])}`)
    }
  }
  const counts = new Map()
  for (const { frame, id } of cues) counts.set(frame, [...(counts.get(frame) ?? []), id])
  for (const [frame, ids] of counts) {
    if (ids.length > 1) findings.push(`${ids.length} cues on one frame (${ids.join(', ')}), at ${place(frame)}`)
  }
  let summary = `${cues.length} cues`
  if (hasAudio) {
    const { lufs, peak } = await loudness(mp4)
    summary += `; true peak ${peak} dB, ${lufs} LUFS`
    if (!(peak <= -1.5)) findings.push(`the true peak is ${peak} dB, above −1.5 dB`)
    if (wholeCut && !(Math.abs(lufs + 14) <= 0.5)) findings.push(`the loudness is ${lufs} LUFS, not −14 (±0.5)`)
  } else {
    summary += '; no audio to measure'
  }
  return result(7, 'Sound', findings.length ? 'fail' : 'pass', summary, findings)
}

/** The camera scale of each app frame on each frame: `id → [{ frame, scale }]`, in runs while it is on screen. */
function cameraRuns(probe) {
  const runs = []
  const open = new Map()
  for (const { frame, cameras } of probe.probes) {
    const scene = probe.scenes.findLast(({ startFrame }) => startFrame <= frame)
    for (const { id, scale } of cameras) {
      const key = `${scene.id}:${id}`
      let runOf = open.get(key)
      if (!runOf || runOf.points.at(-1).frame !== frame - 1) {
        runOf = { id, scene, points: [] }
        open.set(key, runOf)
        runs.push(runOf)
      }
      runOf.points.push({ frame, scale })
    }
  }
  return runs
}

/**
 * The camera's moves: runs of frames on which its scale changes faster than a push (3 % over a shot) does. `points` are
 * consecutive frames.
 */
function movesOf(points) {
  const moves = []
  let start = null
  for (let i = 1; i <= points.length; i++) {
    const moving = i < points.length && Math.abs(Math.log(points[i].scale / points[i - 1].scale)) > MOVING
    if (moving && start === null) start = i - 1
    if (moving || start === null) continue
    const [from, to] = [points[start], points[i - 1]]
    moves.push({ from, to, ratio: Math.max(from.scale, to.scale) / Math.min(from.scale, to.scale) })
    start = null
  }
  return moves
}

function cameraRule(cut, probe, place) {
  const findings = []
  const zoomList = []
  for (const { id, scene, points } of cameraRuns(probe)) {
    const zooms = movesOf(points).filter(({ ratio }) => ratio >= ZOOM)
    zoomList.push(
      ...zooms.map(({ from, to }) => `${id} ×${round(from.scale)} → ×${round(to.scale)} at ${place(from.frame)}`),
    )
    if (cut === 'short') {
      if (!zooms.length) findings.push(`${id} doesn't zoom by 15 % in ${scene.id}`)
      continue
    }
    // From when it comes on screen to when it goes, a zoom starts at least every 5 seconds.
    const marks = [points[0].frame, ...zooms.map(({ from }) => from.frame), points.at(-1).frame + 1]
    for (let i = 1; i < marks.length; i++) {
      if (marks[i] - marks[i - 1] <= ZOOM_EVERY) continue
      const seconds = round((marks[i] - marks[i - 1]) / probe.fps)
      findings.push(
        `${id} doesn't zoom by 15 % for ${seconds} s, from ${place(marks[i - 1])} to ${place(marks[i] - 1)}`,
      )
    }
  }
  const summary = zoomList.length ? `zooms: ${zoomList.join('; ')}` : 'no app frame zooms'
  return result(8, 'Camera', findings.length ? 'warn' : 'pass', summary, findings)
}

const round = (value) => Math.round(value * 100) / 100

async function audioHash(mp4, hasAudio) {
  if (!hasAudio) return null
  const { stdout } = await run('ffmpeg', ['-v', 'error', '-i', mp4, '-map', '0:a', '-f', 'md5', '-'], { capture: true })
  return stdout.trim()
}

async function twiceRule(first, second, hasAudio, place) {
  const findings = []
  if (first.hashes.length !== second.hashes.length) {
    findings.push(`the first render has ${first.hashes.length} frames, the second ${second.hashes.length}`)
  }
  const differ = first.hashes.flatMap((hash, frame) => (second.hashes[frame] === hash ? [] : [frame]))
  if (differ.length) {
    findings.push(`${differ.length} frames differ, the first ${place(differ[0])}: ${second.frameFile(differ[0])}`)
  }
  const [a, b] = [await audioHash(first.mp4, hasAudio), await audioHash(second.mp4, hasAudio)]
  if (a !== b) findings.push('the decoded audio differs')
  const summary = `${first.hashes.length} frames${hasAudio ? ' and the audio' : ''} the same`
  return result(9, 'Same twice', findings.length ? 'fail' : 'pass', findings.length ? '' : summary, findings)
}

function readingRule(probe, place) {
  const findings = []
  const runs = new Map()
  for (const { frame, kit } of probe.probes) {
    for (const { kind, opacity, text } of kit) {
      if ((kind !== 'caption' && kind !== 'callout') || opacity <= 0.5 || !text) continue
      const key = `${kind}:${text}`
      const runOf = runs.get(key)
      // The same text twice on a frame, as in a scene of two layers that each have the caption, is up once.
      if (runOf?.at(-1).to === frame) continue
      if (runOf?.at(-1).to === frame - 1) runOf.at(-1).to = frame
      else runs.set(key, [...(runOf ?? []), { kind, text, from: frame, to: frame }])
    }
  }
  let count = 0
  for (const { kind, text, from, to } of [...runs.values()].flat().sort((a, b) => a.from - b.from)) {
    count++
    const shown = to - from + 1
    // One that is still up when the render ends may go on.
    if (shown >= readFrames(text) || to === probe.frames - 1) continue
    findings.push(
      `${kind} ${quote(text)} shows for ${shown} frames and takes ${readFrames(text)} to read, from ${place(from)}`,
    )
  }
  const summary = `${count} captions and callouts`
  return result(10, 'Time to read', findings.length ? 'warn' : 'pass', summary, findings)
}

/** Tiles pictures into one, `columns` wide, each with its label drawn on it. */
async function tile(files, labels, { columns, width, cut, out, fontSize }) {
  const height = Math.round((width * CUTS[cut].height) / CUTS[cut].width / 2) * 2
  const labelDir = `${out}.labels`
  await mkdir(labelDir, { recursive: true })
  const filters = []
  for (const [i, label] of labels.entries()) {
    const labelFile = path.join(labelDir, `${i}.txt`)
    await writeFile(labelFile, label)
    filters.push(
      `[${i}:v]scale=${width}:${height}:flags=lanczos,` +
        `drawtext=textfile=${labelFile}:font=monospace:fontsize=${fontSize}:fontcolor=white:` +
        `box=1:boxcolor=black@0.7:boxborderw=${Math.round(fontSize / 3)}:x=${fontSize / 2}:y=${fontSize / 2}[t${i}]`,
    )
  }
  const layout = files.map((_, i) => `${(i % columns) * width}_${Math.floor(i / columns) * height}`).join('|')
  const tiles = files.map((_, i) => `[t${i}]`).join('')
  if (files.length > 1) filters.push(`${tiles}xstack=inputs=${files.length}:layout=${layout}:fill=black[sheet]`)
  else filters.push('[t0]null[sheet]')
  const inputs = files.flatMap((file) => ['-i', file])
  try {
    await ffmpeg([...inputs, '-filter_complex', filters.join(';'), '-map', '[sheet]', '-frames:v', '1', out])
  } finally {
    await rm(labelDir, { recursive: true, force: true })
  }
  return out
}

async function contactSheets(cut, rendered, file, wholeCut, place) {
  const { probe, frameFile } = rendered
  const limits = LIMITS[cut]
  const every = (wholeCut ? limits.sheetSeconds : 1) * probe.fps
  const frames = Array.from({ length: Math.ceil(probe.frames / every) }, (_, i) => i * every)
  const labels = frames.map((frame) => place(frame))
  for (const old of (await readdir(OUT)).filter((name) => name.startsWith(`${path.basename(file)}.sheet-`))) {
    await rm(path.join(OUT, old))
  }
  const sheets = []
  const wide = cut === 'long'
  for (let i = 0; i < frames.length; i += SHEET_TILES) {
    const part = frames.slice(i, i + SHEET_TILES)
    sheets.push(
      await tile(part.map(frameFile), labels.slice(i, i + SHEET_TILES), {
        columns: wide ? 4 : 5,
        width: limits.tile,
        cut,
        out: `${file}.sheet-${sheets.length + 1}.png`,
        fontSize: wide ? 22 : 18,
      }),
    )
  }
  const columns = Math.ceil(Math.sqrt((frames.length * (wide ? 9 : 16)) / (wide ? 16 : 9)))
  const overview = await tile(
    frames.map(frameFile),
    frames.map((frame) => clockTime(frame / probe.fps)),
    {
      columns: Math.max(1, wide ? columns : Math.ceil(columns * 1.8)),
      width: limits.overviewTile,
      cut,
      out: `${file}.overview.png`,
      fontSize: 13,
    },
  )
  return { sheets, overview }
}

/** Twelve frames from `start` on, in a grid that reads left to right. */
function strip(cut, rendered, file, start, place) {
  const { probe, frameFile } = rendered
  const first = Math.min(Math.max(0, start), Math.max(0, probe.frames - STRIP_FRAMES))
  const frames = Array.from({ length: Math.min(STRIP_FRAMES, probe.frames) }, (_, i) => first + i)
  const seconds = String(round(first / probe.fps))
  const columns = LIMITS[cut].stripColumns
  return tile(
    frames.map(frameFile),
    frames.map((frame) => `${frame - first + 1}  ${place(frame)}`),
    { columns, width: LIMITS[cut].tile, cut, out: `${file}.strip-${seconds}.png`, fontSize: cut === 'long' ? 20 : 16 },
  )
}

/** The frame before each scene's first camera move. */
function firstMoves(probe) {
  return probe.scenes.map((scene) => {
    const starts = cameraRuns(probe)
      .filter((run) => run.scene === scene)
      .flatMap(({ points }) => movesOf(points).map(({ from }) => from.frame))
    // One more frame before it: the eased start of a move can already be in its first frame.
    return { scene, frame: starts.length ? Math.max(scene.startFrame, Math.min(...starts) - 1) : null }
  })
}

function expectedFrames(cut, scene, probe) {
  if (scene?.startsWith('_')) return probe.frames
  const rows = STORYBOARD.filter(({ id, short }) => (!scene || id === scene) && (cut === 'long' || short))
  return rows.reduce((sum, row) => sum + (cut === 'long' ? row.long.seconds : row.short.seconds) * FPS, 0)
}

const inCut = (cut, scene) =>
  !scene ||
  (scene.startsWith('_')
    ? ['long', 'short'].some((file) => existsSync(sceneFile(scene, file)))
    : cut === 'long' || !!STORYBOARD.find(({ id }) => id === scene)?.short)

const MARK = { pass: '✓', fail: '✗', warn: '!', skip: '-' }

function print(cut, results) {
  for (const { rule, name, status, summary, findings } of results) {
    console.log(`${MARK[status]} ${cut} ${rule} ${name}: ${status}${summary ? `, ${summary}` : ''}`)
    for (const finding of findings) console.log(`    ${finding}`)
  }
}

async function checkCut(cut, options, build) {
  const { scene } = options
  const name = scene ?? 'film'
  if (!inCut(cut, scene)) {
    const line = `- ${cut}: skipped, the ${cut} cut has no scene ${scene}`
    console.log(line)
    return { cut, skipped: line, failed: false }
  }
  const file = path.join(OUT, `${cut}-${name}`)
  const wholeCut = !scene
  const first = await render(cut, scene, file, { build })
  const { probe } = first
  const place = placer(probe, wholeCut)
  const info = await probeVideo(first.mp4)
  const hasAudio = info.streams.some(({ codec_type }) => codec_type === 'audio')

  const results = [
    formatRule(cut, info, expectedFrames(cut, scene, probe)),
    placeholderRule(probe.probes, place),
    safeAreaRule(cut, probe.probes, place),
    typeSizeRule(cut, probe.probes, place),
    parkedRule(cut, first.hashes, probe, place),
    cleanCutRule(probe, place),
    await soundRule(first.cues, hasAudio, first.mp4, wholeCut, place),
    cameraRule(cut, probe, place),
  ]
  if (options.twice) {
    const second = await render(cut, scene, `${file}.twice`, { build: false })
    results.push(await twiceRule(first, second, hasAudio, place))
  } else {
    results.push(result(9, 'Same twice', 'skip', 'not run: add --twice'))
  }
  results.push(readingRule(probe, place))

  const { sheets, overview } = await contactSheets(cut, first, file, wholeCut, place)
  const strips = []
  if (options.strip) {
    if (options.stripAt !== undefined) {
      strips.push(await strip(cut, first, file, Math.round(options.stripAt * probe.fps), place))
    } else {
      for (const { scene: of, frame } of firstMoves(probe)) {
        if (frame === null) console.log(`- ${cut}: no strip for ${of.id}, whose camera doesn't move`)
        else strips.push(await strip(cut, first, file, frame, place))
      }
    }
  }

  console.log()
  print(cut, results)
  const report = {
    cut,
    scene: scene ?? null,
    video: first.mp4,
    frames: first.framesDir,
    results,
    sheets,
    overview,
    strips,
  }
  await writeFile(`${file}.check.json`, `${JSON.stringify(report, null, 2)}\n`)
  for (const sheet of [...sheets, overview, ...strips]) console.log(`  ${sheet}`)
  console.log(`  ${file}.check.json`)
  return { cut, failed: results.some(({ status }) => status === 'fail') }
}

let exitCode = 0
try {
  const options = readOptions()
  await mkdir(OUT, { recursive: true })
  let build = options.build
  const checked = []
  for (const cut of options.cuts) {
    const checkedCut = await checkCut(cut, options, build)
    checked.push(checkedCut)
    if (!checkedCut.skipped) build = false
  }
  const failed = checked.filter(({ failed }) => failed).map(({ cut }) => cut)
  console.log(failed.length ? `\nThe check failed: ${failed.join(' and ')}` : '\nThe check passed')
  exitCode = failed.length ? 1 : 0
} catch (error) {
  console.error(error instanceof CheckError ? error.message : (error.stack ?? error))
  exitCode = 2
}
process.exit(exitCode)
