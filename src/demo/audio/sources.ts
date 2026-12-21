import { createPlayer, type Environment, type MusicManifest, type SfxManifest, type Sources } from './player'

/*
 * The manifests and the sound files, found by their path: the demo builds and plays without any of them, since the
 * files come from other tickets. The loaders are lazy, so that nothing is fetched until the preview asks.
 */
const sfxManifest = import.meta.glob<SfxManifest>('./sfx.json', { import: 'default' })
const musicManifest = import.meta.glob<MusicManifest>('./music.json', { import: 'default' })
const files = import.meta.glob<string>('./**/*.{ogg,opus,m4a,mp3,wav,flac,aac}', { query: '?url', import: 'default' })

/** `file` is relative to this folder, as in the manifests. */
const fileKey = (file: string) => `./${file.replace(/^\.?\//, '')}`

const defaultSources: Sources = {
  sfx: async () => (await sfxManifest['./sfx.json']?.()) ?? null,
  music: async () => (await musicManifest['./music.json']?.()) ?? null,
  fileUrl: async (file) => (await files[fileKey(file)]?.()) ?? null,
}

const browserEnvironment: Environment = {
  createContext: () => new AudioContext(),
  storage: (() => {
    try {
      return window.sessionStorage
    } catch {
      return null
    }
  })(),
  onGesture(callback) {
    const events = ['pointerdown', 'keydown'] as const
    const run = () => {
      for (const name of events) window.removeEventListener(name, run, true)
      callback()
    }
    for (const name of events) window.addEventListener(name, run, true)
  },
  fetchData: async (url) => (await fetch(url)).arrayBuffer(),
}

/** The player of the browser preview. */
export const createBrowserPlayer = () => createPlayer(defaultSources, browserEnvironment)
