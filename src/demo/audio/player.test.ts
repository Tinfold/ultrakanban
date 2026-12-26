import assert from 'node:assert/strict'
import { describe, mock, test } from 'node:test'
import { Playback, runningActionFrame } from '../stage/playback'
import { playSound } from './cue-log'
import { createPlayer, musicPosition, type Sources } from './player'

const scenes = [
  { id: 'a', title: 'A', captions: [], startFrame: 0, frames: 300 },
  { id: 'b', title: 'B', captions: [], startFrame: 300, frames: 300 },
]

type Started = { buffer: string; gain: number; offset: number | undefined; at: number }

/** An audio context that writes down what is started on it, and runs on the time the test sets. */
function fakeContext() {
  const started: Started[] = []
  const stopped: Started[] = []
  const ctx = {
    state: 'running' as string,
    currentTime: 0,
    destination: {},
    resume: async () => void (ctx.state = 'running'),
    decodeAudioData: async (data: ArrayBuffer) => ({ name: new TextDecoder().decode(data), duration: 200 }),
    createGain() {
      const node = { gain: { value: 1 }, connect: (next: unknown) => next }
      return node
    },
    createBufferSource() {
      let gain = { gain: { value: 1 } }
      const source = {
        buffer: null as unknown as { name: string; duration: number },
        onended: null as (() => void) | null,
        connect(node: typeof gain) {
          gain = node
          return node
        },
        disconnect() {},
        start(_when?: number, offset?: number) {
          started.push({ buffer: source.buffer.name, gain: gain.gain.value, offset, at: ctx.currentTime })
        },
        stop() {
          stopped.push(started[started.length - 1])
        },
      }
      return source
    },
  }
  return { ctx, started, stopped }
}

const sources = (over: Partial<Sources> = {}): Sources => ({
  sfx: async () => ({ tick: { file: 'sfx/tick.ogg', gain: 0.5 }, pop: { file: 'sfx/missing.ogg' } }),
  music: async () => ({ file: 'music/track.m4a', start: { long: 0, short: 60 }, gain: 0.4 }),
  fileUrl: async (file) => (file.includes('missing') ? null : file),
  ...over,
})

const settled = () => new Promise((resolve) => setImmediate(resolve))

async function setup(over: Partial<Sources> = {}, stored: string | null = '1') {
  const { ctx, started, stopped } = fakeContext()
  const store = new Map<string, string>(stored === null ? [] : [['demo-sound', stored]])
  const gestures: (() => void)[] = []
  const player = createPlayer(sources(over), {
    createContext: () => ctx,
    storage: { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => void store.set(key, value) },
    onGesture: (callback) => void gestures.push(callback),
    fetchData: async (url) => new TextEncoder().encode(url).buffer as ArrayBuffer,
  })
  const playback = new Playback({ scenes })
  playback.setMounted()
  let now = 1000
  const advance = (ms: number) => {
    // The audio clock runs along with the stage's.
    ctx.currentTime += ms / 1000
    playback.tick((now += ms))
  }
  const stage = { cut: 'long' as const, playback }
  return { ctx, started, stopped, store, gestures, player, playback, advance, stage }
}

describe('the preview sound', () => {
  test('puts the music where the render has it, and moves it with a jump', async () => {
    const t = await setup()
    await settled()
    t.gestures.shift()?.()
    await settled()
    t.player.attach(t.stage, true)
    t.playback.play()
    t.advance(0)
    t.advance(1000)
    assert.equal(t.started.length, 1)
    assert.equal(t.started[0].buffer, 'music/track.m4a')
    assert.equal(t.started[0].gain, 0.4)
    assert.equal(t.started[0].offset, 0)
    t.advance(1000 / 30)
    assert.equal(t.started.length, 1, 'it plays on without a restart')
    t.playback.jumpTo(1)
    t.advance(0)
    t.advance(1000 / 30)
    const last = t.started[t.started.length - 1]
    assert.ok(Math.abs((last.offset ?? -1) - musicPosition(0, t.playback.globalFrame)) < 0.05)
    assert.equal(last.offset, 10)
  })

  test('pauses with the stage and goes on from where it is', async () => {
    const t = await setup()
    await settled()
    t.gestures.shift()?.()
    await settled()
    t.player.attach(t.stage, true)
    t.playback.play()
    t.advance(0)
    t.advance(3000)
    t.playback.pause()
    assert.equal(t.stopped.length, 1)
    t.ctx.currentTime = 5
    t.playback.play()
    t.advance(0)
    t.advance(1000 / 30)
    const last = t.started[t.started.length - 1]
    assert.ok(last.offset !== undefined && Math.abs(last.offset - 3) < 0.1)
    assert.equal(last.at, 5)
  })

  test('starts the short cut at its own start', async () => {
    const t = await setup()
    await settled()
    t.gestures.shift()?.()
    await settled()
    t.player.attach({ ...t.stage, cut: 'short' }, true)
    t.playback.play()
    t.advance(0)
    t.advance(1000 / 30)
    assert.equal(t.started[0].offset, 60)
  })

  test('has no music without withMusic, but plays the cues', async () => {
    const t = await setup()
    await settled()
    t.gestures.shift()?.()
    await settled()
    t.player.attach(t.stage, false)
    t.playback.instances[0].actions.add({
      frame: 15,
      done: false,
      run: () => {
        assert.equal(runningActionFrame(), 15)
        playSound('tick', { gain: 0.5 })
        playSound('pop')
      },
    })
    t.playback.play()
    t.advance(0)
    t.advance(1000)
    assert.deepEqual(
      t.started.map(({ buffer, gain }) => [buffer, gain]),
      [['sfx/tick.ogg', 0.25]],
      'the tick at the file’s gain times the cue’s; a sound without a file is skipped',
    )
  })

  test('is silent until it is on, and remembers the switch', async () => {
    const t = await setup({}, null)
    await settled()
    t.player.attach(t.stage, true)
    t.playback.play()
    t.advance(0)
    t.advance(1000)
    assert.equal(t.started.length, 0)
    assert.equal(t.player.enabled, false)
    t.player.toggle()
    assert.equal(t.store.get('demo-sound'), '1')
    await settled()
    t.advance(1000 / 30)
    assert.equal(t.started.length, 1)
    t.player.toggle()
    assert.equal(t.store.get('demo-sound'), '0')
    assert.equal(t.stopped.length, 1)
  })

  test('waits for a click when the browser holds the sound back', async () => {
    const t = await setup()
    t.ctx.state = 'suspended'
    t.ctx.resume = async () => {}
    await settled()
    t.player.attach(t.stage, true)
    t.playback.play()
    t.advance(0)
    t.advance(1000)
    assert.equal(t.started.length, 0)
  })

  test('works silently with no manifest or no file', async () => {
    const warn = mock.method(console, 'warn', () => {})
    const error = mock.method(console, 'error', () => {})
    for (const over of [
      { sfx: async () => null, music: async () => null },
      { fileUrl: async () => null },
      { sfx: async () => Promise.reject(new Error('no')), music: async () => null },
    ]) {
      const t = await setup(over, null)
      assert.equal(t.player.empty, false, 'it is not known yet')
      await settled()
      assert.equal(t.player.empty, true)
      t.player.toggle()
      t.player.attach(t.stage, true)
      t.playback.play()
      t.advance(0)
      t.advance(1000)
      await settled()
      assert.equal(t.started.length, 0)
    }
    assert.equal(error.mock.callCount(), 0)
    assert.equal(warn.mock.callCount(), 1, 'only a manifest that is broken is told')
    mock.restoreAll()
  })
})
