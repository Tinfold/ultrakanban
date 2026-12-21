import { onCue, type Cue } from './cue-log'
import type { SoundId } from './ids'
import { FPS, type CutId } from '../config'
import type { Playback } from '../stage/playback'

/** `sfx.json`: each sound's file, relative to the manifest, and the gain it is mixed at. */
export type SfxManifest = Partial<Record<SoundId, { file?: string; gain?: number }>>
/** `music.json`: the file, where each cut starts in it (seconds) and its gain. Its other fields are credits. */
export type MusicManifest = { file?: string; start?: Partial<Record<CutId, number>>; gain?: number }

/** Where the player finds what it plays; each one resolves to null when there is nothing. */
export type Sources = {
  sfx(): Promise<SfxManifest | null>
  music(): Promise<MusicManifest | null>
  /** The URL of a sound file, from its path in a manifest. */
  fileUrl(file: string): Promise<string | null>
}

/*
 * What the player uses of the Web Audio API, so that this file doesn't need the DOM's types (it is tested in Node, with
 * a fake context).
 */
export type AudioBufferLike = { readonly duration: number }
type GainLike = { gain: { value: number }; connect(to: unknown): unknown }
type SourceLike = {
  buffer: AudioBufferLike | null
  onended: ((...args: never[]) => unknown) | null
  connect(to: unknown): unknown
  disconnect(): void
  start(when?: number, offset?: number): void
  stop(): void
}
export type ContextLike = {
  readonly state: string
  readonly currentTime: number
  readonly destination: unknown
  resume(): Promise<void>
  decodeAudioData(data: ArrayBuffer): Promise<AudioBufferLike>
  createGain(): GainLike
  createBufferSource(): SourceLike
}

/** The preview's part of the world, to be replaced in tests. */
export type Environment = {
  createContext(): ContextLike
  storage: Pick<Storage, 'getItem' | 'setItem'> | null
  /** Calls back once, at the first click or key press. */
  onGesture(callback: () => void): void
  fetchData(url: string): Promise<ArrayBuffer>
}

const STORAGE_KEY = 'demo-sound'

/** The music is moved when it is further than this (seconds) from the stage's clock. */
export const MUSIC_DRIFT = 0.08

/** Where the music is, in seconds into its file, when the film is `frame` frames in. */
export const musicPosition = (start: number, frame: number) => start + frame / FPS

type Music = { source: SourceLike; at: number; since: number }

/**
 * The sound of the browser preview, never of the render: the sound effects of the cues as they happen, and the music
 * under the stage's clock. README.md has what it does.
 */
export function createPlayer(sources: Sources, env: Environment) {
  let enabled = env.storage?.getItem(STORAGE_KEY) === '1'
  /** Whether the manifests are read: before it, nobody can say whether there is anything to play. */
  let known = false
  let context: ContextLike | null = null
  const effects = new Map<SoundId, { url: string; gain: number; buffer?: AudioBufferLike }>()
  let music: { url: string; start: Partial<Record<CutId, number>>; gain: number; buffer?: AudioBufferLike } | null =
    null
  let decoding: Promise<void> | null = null
  let playing: Music | null = null
  let sync = () => {}
  const listeners = new Set<() => void>()

  const publish = () => {
    for (const listener of [...listeners]) listener()
  }
  const audible = () => enabled && context?.state === 'running'

  async function discover() {
    try {
      const [sfx, track] = await Promise.all([sources.sfx(), sources.music()])
      for (const [id, entry] of Object.entries(sfx ?? {}) as [SoundId, NonNullable<SfxManifest[SoundId]>][]) {
        const url = entry.file ? await sources.fileUrl(entry.file) : null
        if (url) effects.set(id, { url, gain: entry.gain ?? 1 })
      }
      const url = track?.file ? await sources.fileUrl(track.file) : null
      if (track && url) music = { url, start: track.start ?? {}, gain: track.gain ?? 1 }
    } catch (error) {
      console.warn("The demo's sound manifests could not be read; the preview stays silent", error)
    }
    known = true
    publish()
    if (enabled) void ensureReady()
  }

  /** Decodes the sound files, once; they are only fetched when the sound is on. */
  function load() {
    if (!context) return Promise.resolve()
    const ctx = context
    decoding ??= (async () => {
      const decode = async (item: { url: string; buffer?: AudioBufferLike }) => {
        try {
          item.buffer = await ctx.decodeAudioData(await env.fetchData(item.url))
        } catch (error) {
          console.warn(`The demo sound ${item.url} could not be loaded`, error)
        }
      }
      await Promise.all([...effects.values(), ...(music ? [music] : [])].map(decode))
      sync()
    })()
    return decoding
  }

  /** Makes the audio context (that needs a click or key press before it) and loads the files. */
  async function ensureReady() {
    if (!known || !enabled) return
    context ??= env.createContext()
    try {
      if (context.state !== 'running') await context.resume()
    } catch {
      return
    }
    await load()
    sync()
  }

  function stopMusic() {
    if (!playing) return
    const { source } = playing
    playing = null
    source.onended = null
    try {
      source.stop()
    } catch {
      // It had stopped already.
    }
    source.disconnect()
  }

  function startMusic(offset: number) {
    const ctx = context!
    stopMusic()
    const source = ctx.createBufferSource()
    source.buffer = music!.buffer!
    const gain = ctx.createGain()
    gain.gain.value = music!.gain
    source.connect(gain)
    gain.connect(ctx.destination)
    const entry = { source, at: offset, since: ctx.currentTime }
    source.onended = () => {
      if (playing === entry) playing = null
    }
    source.start(0, offset)
    playing = entry
  }

  const playEffect = (cue: Cue) => {
    const effect = effects.get(cue.id)
    if (!effect?.buffer || !audible()) return
    const ctx = context!
    const source = ctx.createBufferSource()
    source.buffer = effect.buffer
    const gain = ctx.createGain()
    gain.gain.value = cue.gain * effect.gain
    source.connect(gain)
    gain.connect(ctx.destination)
    source.start()
    source.onended = () => source.disconnect()
  }

  void discover()
  if (enabled) env.onGesture(() => void ensureReady())

  const player = {
    /** Whether the sound switch is on. */
    get enabled() {
      return enabled
    },
    /** True once it is known that there is no sound file at all. */
    get empty() {
      return known && effects.size === 0 && !music
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    /** To be called from a click or key press: a browser only starts sound after one. */
    setEnabled(on: boolean) {
      enabled = on
      try {
        env.storage?.setItem(STORAGE_KEY, on ? '1' : '0')
      } catch {
        // The preview works without remembering.
      }
      if (on) void ensureReady()
      else stopMusic()
      publish()
    },
    toggle() {
      player.setEnabled(!enabled)
    },
    /**
     * Plays a session's sound: its cues, and the music when `withMusic`, from where the stage's clock is. Returns the
     * function that ends it.
     */
    attach({ cut, playback }: { cut: CutId; playback: Playback }, withMusic: boolean) {
      sync = () => {
        const start = music?.start[cut]
        if (!withMusic || start === undefined || !music?.buffer || !audible() || !playback.playing) return stopMusic()
        // While a scene waits for its loading work, the film stands still: leave the music as it is.
        if (playback.current.frame < 0) return
        const wanted = musicPosition(start, playback.globalFrame)
        if (wanted >= music.buffer.duration) return stopMusic()
        if (playing && Math.abs(playing.at + (context!.currentTime - playing.since) - wanted) <= MUSIC_DRIFT) return
        startMusic(wanted)
      }
      const stops = [onCue(playEffect), playback.subscribe(() => sync()), player.subscribe(() => sync())]
      sync()
      return () => {
        for (const stop of stops) stop()
        stopMusic()
        sync = () => {}
      }
    },
  }
  return player
}

export type Player = ReturnType<typeof createPlayer>
