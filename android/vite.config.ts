import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'

/**
 * The Android app's UI page: the same React renderer as desktop (src/renderer), built from android.html,
 * with 'electron' swapped for the Android bridge. Output goes into the Android app's assets.
 *   npm run android:web
 */
const root = resolve(__dirname, '..')

/** src/main/party.ts imports 'mqtt': on Android it gets a stand-in that loads the real package only when a party starts */
const lazyMqtt = {
  name: 'triad-lazy-mqtt',
  enforce: 'pre' as const,
  resolveId(source: string, importer?: string) {
    if (source === 'mqtt' && importer && /[\\/]src[\\/]main[\\/]party\.ts$/.test(importer)) return resolve(__dirname, 'web/mqtt-lazy.ts')
    return null
  }
}

export default defineConfig({
  root: resolve(root, 'src/renderer'),
  base: './',
  publicDir: false,
  resolve: {
    alias: [
      { find: /^electron$/, replacement: resolve(__dirname, 'web/electron-ui.ts') },
      { find: /^node:crypto$/, replacement: resolve(__dirname, 'web/node-crypto.ts') },
      { find: '@shared', replacement: resolve(root, 'src/shared') },
      { find: '@', replacement: resolve(root, 'src/renderer/src') }
    ]
  },
  define: { global: 'globalThis' },
  plugins: [lazyMqtt, react(), tailwind()],
  build: {
    outDir: resolve(__dirname, 'app/src/main/assets/ui'),
    emptyOutDir: true,
    target: 'chrome90',
    chunkSizeWarningLimit: 4000,
    rollupOptions: { input: resolve(root, 'src/renderer/android.html') }
  }
})
