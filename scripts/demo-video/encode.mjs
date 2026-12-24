import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { rename, rm } from 'node:fs/promises'
import { RenderError } from './errors.mjs'

/**
 * Starts ffmpeg, which makes an MP4 of the pictures it is given. The file only gets its name when it is complete, so a
 * render that fails leaves the last good one alone.
 */
export function encode(ffmpeg, { out, fps, width, height }) {
  const part = `${out}.part`
  const child = spawn(
    ffmpeg,
    [
      ...['-hide_banner', '-loglevel', 'error', '-y'],
      ...['-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'png', '-i', '-'],
      // Converted to the colours of HD video, and marked as such: players guess otherwise.
      ...['-vf', `scale=${width}:${height}:flags=lanczos:out_color_matrix=bt709:out_range=tv,format=yuv420p`],
      ...['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'],
      ...['-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'],
      ...['-f', 'mp4', part],
    ],
    // A process group of its own: Ctrl+C is for this script, which then stops ffmpeg itself.
    { stdio: ['pipe', 'ignore', 'pipe'], detached: true },
  )
  let errors = ''
  child.stderr.on('data', (data) => (errors += data))
  const closed = new Promise((resolve) => {
    child.once('error', (error) => resolve(error.message))
    child.once('close', (code, signal) => resolve(code === 0 ? null : errors.trim() || `stopped by ${signal ?? code}`))
  })
  const failed = closed.then((problem) => {
    throw new RenderError(`ffmpeg failed: ${problem ?? 'it stopped before the last frame'}`)
  })
  failed.catch(() => {})
  // Writing to an ffmpeg that has stopped: `failed` has the reason.
  child.stdin.on('error', () => {})

  return {
    async write(png) {
      if (!child.stdin.write(png)) await Promise.race([once(child.stdin, 'drain'), failed])
    },
    async finish() {
      child.stdin.end()
      const problem = await closed
      if (problem) throw new RenderError(`ffmpeg failed: ${problem}`)
      await rename(part, out)
    },
    async stop() {
      child.kill('SIGKILL')
      await closed
      await rm(part, { force: true })
    },
  }
}
