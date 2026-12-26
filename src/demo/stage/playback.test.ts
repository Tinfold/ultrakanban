import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { Playback, runningActionFrame, type SceneInstance } from './playback'

/** Two scenes, of 2 and 1 seconds. */
const scenes = [
  { id: 'a', title: 'A', captions: [], startFrame: 0, frames: 60 },
  { id: 'b', title: 'B', captions: [], startFrame: 60, frames: 30 },
]

type Options = Partial<ConstructorParameters<typeof Playback>[0]>

/** A playback that is playing, and a function that ticks it so many ms later. */
function start(options: Options = {}) {
  const playback = new Playback({ scenes, ...options })
  playback.setMounted()
  playback.play()
  let now = 1000
  playback.tick(now)
  return { playback, advance: (ms: number) => playback.tick((now += ms)) }
}

/** What `useAt` does; the log gets the global frame of the action. */
function at(instance: SceneInstance, frame: number, log: unknown[], run = () => {}) {
  instance.actions.add({
    frame,
    done: false,
    run: () => {
      log.push(runningActionFrame())
      run()
    },
  })
}

const settled = () => new Promise((resolve) => setImmediate(resolve))

describe('the clock', () => {
  test('shows every frame once when it ticks once a frame', () => {
    const { playback, advance } = start()
    const frames = [playback.globalFrame]
    for (let i = 1; i < 90; i++) {
      advance(1000 / 30)
      frames.push(playback.globalFrame)
    }
    assert.deepEqual(
      frames,
      Array.from({ length: 90 }, (_, i) => i),
    )
  })

  test('holds while paused', () => {
    const { playback, advance } = start()
    advance(500)
    playback.pause()
    advance(700)
    playback.play()
    advance(100)
    assert.equal(playback.globalFrame, 18)
  })

  test('stops on the last frame, and starts over when played again', () => {
    let restarts = 0
    const { playback, advance } = start({ onRestart: () => restarts++ })
    advance(5000)
    assert.deepEqual([playback.globalFrame, playback.playing, playback.ended, restarts], [89, false, true, 0])
    playback.play()
    advance(10)
    assert.deepEqual([playback.globalFrame, playback.playing, playback.ended, restarts], [0, true, false, 1])
  })

  test('loops as a new play of the scene', () => {
    const { playback, advance } = start({ scenes: [scenes[0]], loop: true })
    const first = playback.current
    advance(2000)
    assert.ok(playback.playing)
    assert.notEqual(playback.current.key, first.key)
    assert.equal(playback.globalFrame, 0)
  })

  test('mounts the next scene one second early, before its frame 0, and keeps it when its turn comes', () => {
    const { playback, advance } = start()
    advance(950)
    assert.equal(playback.instances.length, 1)
    advance(50)
    const next = playback.instances[1]
    const log: unknown[] = []
    at(next, 0, log)
    advance(900)
    assert.deepEqual([next.frame, log], [-1, []])
    advance(100)
    assert.equal(playback.current, next)
    assert.deepEqual([playback.instances.length, next.frame, log], [1, 0, [60]])
  })
})

describe('actions', () => {
  test('run once, in frame order, with the frame they were set for', () => {
    const log: unknown[] = []
    const { playback, advance } = start()
    for (const frame of [12, 5, 59, 60]) at(playback.current, frame, log)
    advance(500)
    assert.deepEqual(log, [5, 12])
    // The rest of a scene still runs when a slow tick goes past its end; what lies after the end never does.
    advance(1600)
    assert.deepEqual(log, [5, 12, 59])
    assert.equal(playback.globalFrame, 63)
    assert.equal(runningActionFrame(), null)
  })

  test('run in the same tick when another action adds them late', () => {
    const log: unknown[] = []
    const { playback, advance } = start()
    const { current } = playback
    at(current, 10, log, () => at(current, 8, log))
    advance(400)
    assert.deepEqual(log, [10, 8])
  })

  test('that fail are reported and stop nothing', (t) => {
    const error = t.mock.method(console, 'error', () => {})
    const log: unknown[] = []
    const { playback, advance } = start()
    at(playback.current, 1, log, () => {
      throw new Error('broken')
    })
    at(playback.current, 2, log)
    advance(100)
    assert.deepEqual([log, error.mock.callCount(), playback.globalFrame], [[1, 2], 1, 3])
  })
})

describe('loading work', () => {
  test('holds a scene before its frame 0 in the preview, whatever time goes by', async () => {
    let finish = () => {}
    const log: unknown[] = []
    const { playback, advance } = start({ holdForLoading: true })
    advance(1100)
    const next = playback.instances[1]
    at(next, 0, log)
    playback.addLoading(next, new Promise<void>((resolve) => (finish = resolve)))
    advance(1000)
    advance(1000)
    assert.deepEqual([playback.current, next.frame, playback.globalFrame, log], [next, -1, 60, []])
    finish()
    await settled()
    advance(1000)
    assert.deepEqual([playback.globalFrame, log], [60, [60]])
    advance(100)
    assert.equal(playback.globalFrame, 63)
  })

  test('never holds the clock of a render', () => {
    const { playback, advance } = start()
    playback.addLoading(null, new Promise(() => {}))
    advance(1000)
    assert.equal(playback.globalFrame, 30)
  })

  test('ready waits for the first scene and the page, idle for every scene', async (t) => {
    t.mock.method(console, 'error', () => {})
    const playback = new Playback({ scenes })
    const log: string[] = []
    void playback.ready().then(() => log.push('ready'))
    void playback.idle().then(() => log.push('idle'))
    await settled()
    assert.deepEqual(log, [], 'nothing is mounted yet')

    const other = { ...playback.current }
    const endPage = playback.addLoading(null, new Promise(() => {}))
    // Work that fails is over too.
    playback.addLoading(playback.current, Promise.reject(new Error('offline')))
    const endOther = playback.addLoading(other, new Promise(() => {}))
    playback.setMounted()
    await settled()
    assert.deepEqual(log, [])
    endPage()
    await settled()
    assert.deepEqual(log, ['ready'])
    endOther()
    await settled()
    assert.deepEqual(log, ['ready', 'idle'])
  })
})
