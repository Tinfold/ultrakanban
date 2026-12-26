import { RenderError } from './errors.mjs'
import { drawFrame, keepRealTime, probeFrame, takeOverMotion } from './in-page.mjs'

/** A Tuesday mid-morning, so that the dates the app shows look like a working day. */
const START = '2027-01-12T10:42:00Z'
const TIMEOUT = 30_000
/** How far the clock moves at a time while a scene loads, in ms. */
const LOADING_STEP = 10

/**
 * Opens the demo page with its clock standing still, to be moved by `step`. `fail` is called with what goes wrong in
 * the page.
 */
export async function openFilm(browser, { origin, cut, scene, from, scale, fail }) {
  const context = await browser.newContext({
    deviceScaleFactor: scale,
    timezoneId: 'UTC',
    locale: 'en-US',
    serviceWorkers: 'block',
  })
  // In this order, on every page and iframe.
  await context.addInitScript(keepRealTime)
  // Not `install`, whose clock runs on from there until it is paused.
  await context.clock.pauseAt(START)
  await context.addInitScript(takeOverMotion)

  await context.route('**/*', (route) => {
    const url = route.request().url()
    if (new URL(url).origin === origin) return route.continue()
    fail(new RenderError(`The page asked for ${url}. Everything in the film has to come from the demo page itself.`))
    return route.abort()
  })
  const page = await context.newPage()
  page.on('pageerror', (error) => fail(new RenderError(`Error in the page: ${error.stack ?? error}`)))
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    const { url, lineNumber } = message.location()
    fail(
      new RenderError(`console.error in the page: ${message.text()}${url ? `\n    at ${url}:${lineNumber + 1}` : ''}`),
    )
  })
  page.on('websocket', (socket) => fail(new RenderError(`The page opened a WebSocket to ${socket.url()}`)))
  page.on('crash', () => fail(new RenderError('The page crashed')))

  const loading = new Set()
  page.on('request', (request) => loading.add(request))
  page.on('requestfinished', (request) => loading.delete(request))
  page.on('requestfailed', (request) => loading.delete(request))

  const params = new URLSearchParams({ render: '1', cut })
  if (scene) params.set('scene', scene)
  else if (from) params.set('t', String(from))
  await page.goto(`${origin}/demo.html?${params}`)
  const info = await page.evaluate(() => {
    if (!window.__demo) return null
    const { width, height, fps, totalFrames, scenes } = window.__demo
    return { width, height, fps, totalFrames, scenes }
  })
  if (!info) throw new RenderError(`The ${cut} cut has no scene “${scene}”`)
  // A session of its own takes the pictures, and Chromium draws them at the size that this session has set.
  const devtools = await context.newCDPSession(page)
  const { width, height } = info
  await devtools.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false })

  let clock = 0
  /** How far the clock is ahead of the video, because of loading work. */
  let ahead = 0
  async function moveClock(to) {
    // The timers that are due run in this call, and their errors come out of it.
    await page.clock.runFor(to - clock).catch((error) => {
      throw new RenderError(`Error in the page: ${error.message.replace(/^clock\.runFor: /, '')}`)
    })
    clock = to
  }

  /** Moves the page to a moment of the video, in ms, and waits until it has drawn it. */
  async function step(time) {
    // The clock only has whole milliseconds and rounds each step up. Rounding the moment instead keeps it from drifting,
    // and up, because the film shows a frame once its time has come.
    await moveClock(Math.ceil(time - 1e-6) + ahead)
    const deadline = Date.now() + TIMEOUT
    for (;;) {
      const idle = await page.evaluate(drawFrame, { time, timeout: TIMEOUT })
      if (idle && loading.size === 0) return
      if (Date.now() > deadline) {
        const urls = [...loading].map((request) => request.url())
        throw new RenderError(
          `Still loading after ${TIMEOUT / 1000} s: ${urls.join(', ') || "a scene's loading work isn't done"}`,
        )
      }
      if (idle) continue
      // Loading work may wait for a timer, as that of `AppFrame` does. The clock moves on for it, and the film doesn't.
      ahead += LOADING_STEP
      await moveClock(clock + LOADING_STEP)
      await page.evaluate(() => window.__demo.skipGap())
    }
  }

  /** A PNG of the page. The same picture as `page.screenshot()`, which takes three times as long. */
  async function screenshot() {
    const { data } = await devtools.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true })
    return Buffer.from(data, 'base64')
  }

  await step(0)
  await page.evaluate(async () => {
    await window.__demo.ready
    window.__demo.start()
  })
  // The clock starts on the tick after `start`, at frame 0, without counting the time before it. Without this tick the
  // film's frame 0 would only be drawn by `step` of the video's frame 1, and every picture would come a frame after its
  // sound and its bar line.
  await step(0)

  return {
    ...info,
    step,
    screenshot,
    cues: () => page.evaluate(() => window.__demo.cues()),
    /** What `check.mjs` measures on the frame that is drawn: `probeFrame` in `in-page.mjs`. */
    probe: (full) => page.evaluate(probeFrame, { full }),
    close: () => context.close(),
  }
}
