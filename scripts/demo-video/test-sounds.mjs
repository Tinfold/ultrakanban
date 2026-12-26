/*
 * Writes stand-in sounds for testing the mix: node scripts/demo-video/test-sounds.mjs <dir>, then render with
 * --audio-dir <dir>. Each sound is a short sine beep, and the music is a click track at 120 BPM. README.md has more.
 */
import { spawn } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '../..')
const BEEP = 0.08
/** Length of the click track, in seconds: enough for the long cut from 32 s on. */
const TRACK = 260

function ffmpeg(args) {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...args], {
      stdio: ['ignore', 'ignore', 'inherit'],
    })
    child.once('error', reject)
    child.once('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg stopped with ${code}`))))
  })
}

const dir = process.argv[2]
if (!dir) {
  console.error('Usage: node scripts/demo-video/test-sounds.mjs <dir>')
  process.exit(1)
}
await mkdir(path.join(dir, 'sfx'), { recursive: true })
await mkdir(path.join(dir, 'music'), { recursive: true })

// The ids, from the one list of them.
const source = await readFile(path.join(ROOT, 'src/demo/audio/ids.ts'), 'utf8')
const ids = [...source.slice(source.indexOf('['), source.indexOf(']')).matchAll(/'([^']+)'/g)].map(([, id]) => id)

const sfx = {}
for (const [index, id] of ids.entries()) {
  const file = `sfx/${id}.ogg`
  // A pitch of its own for each id, with a 5 ms fade at both ends so it starts cleanly.
  const filter = `sine=frequency=${600 + 100 * index}:sample_rate=48000:duration=${BEEP},afade=t=in:d=0.005,afade=t=out:st=${BEEP - 0.005}:d=0.005`
  await ffmpeg(['-f', 'lavfi', '-i', filter, '-ac', '2', '-c:a', 'libvorbis', '-q:a', '6', path.join(dir, file)])
  sfx[id] = { file, gain: 0.8 }
}
await writeFile(path.join(dir, 'sfx.json'), `${JSON.stringify(sfx, null, 2)}\n`)

// A 20 ms click of 2 kHz on every beat, from 0 s on; louder on the first beat of a bar.
const click = `aevalsrc='if(lt(mod(t,0.5),0.02),(if(lt(mod(t,2),0.5),0.9,0.5))*sin(2*PI*2000*t),0)':s=48000:d=${TRACK}`
await ffmpeg(['-f', 'lavfi', '-i', click, '-ac', '2', '-c:a', 'aac', '-b:a', '192k', path.join(dir, 'music/track.m4a')])
const music = {
  file: 'music/track.m4a',
  bpm: 120,
  start: { long: 0, short: 32 },
  gain: 0.5,
  title: 'Click track (stand-in)',
  artist: 'test-sounds.mjs',
  license: 'none',
}
await writeFile(path.join(dir, 'music.json'), `${JSON.stringify(music, null, 2)}\n`)
console.log(`Stand-in sounds for ${ids.length} ids and a click track in ${dir}`)
