import path from 'node:path'
import { mergeConfig } from 'vite'
import base from './vite.config.ts'

/** The demo video's pages (src/demo), kept out of the app's own build: the stage, and the app it shows in iframes. */
export default mergeConfig(base, {
  build: {
    outDir: 'dist-demo',
    rolldownOptions: {
      input: ['demo.html', 'demo-app.html'].map((file) => path.resolve(import.meta.dirname, file)),
    },
  },
})
