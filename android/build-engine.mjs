// Builds the script Android injects into the hidden YouTube Music page: the desktop engine (src/preload/engine)
// with 'electron' swapped for the Android bridge, as one self-contained file.
//   npm run android:web   (or: node android/build-engine.mjs)
import { build } from 'esbuild'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const out = process.argv[2] ? resolve(process.argv[2]) : join(here, 'app/src/main/assets/engine.js')

const aliases = {
  name: 'triad-aliases',
  setup(b) {
    b.onResolve({ filter: /^electron$/ }, () => ({ path: join(here, 'web/electron-engine.ts') }))
    b.onResolve({ filter: /^@shared\// }, (a) => ({ path: join(root, 'src/shared', a.path.slice('@shared/'.length) + '.ts') }))
  }
}

await build({
  entryPoints: [join(here, 'web/engine-entry.ts')],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['chrome90'],
  minify: true,
  legalComments: 'none',
  outfile: out,
  plugins: [aliases],
  logLevel: 'info'
})
