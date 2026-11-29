/**
 * What `import ... from 'electron'` means inside the Android UI page (the build aliases 'electron' to this file).
 * Only the pieces the shared code actually uses: contextBridge + ipcRenderer + webFrame (src/preload/ui.ts)
 * and net.fetch (src/main/lyrics.ts).
 */
import { nativeFetch } from './native'
export { ipcRenderer } from './ipc'

export const contextBridge = {
  exposeInMainWorld(key: string, api: unknown) { (window as unknown as Record<string, unknown>)[key] = api }
}

export const webFrame = {
  setZoomFactor(factor: number) { document.documentElement.style.setProperty('zoom', String(factor)) },
  getZoomFactor: () => Number(document.documentElement.style.getPropertyValue('zoom')) || 1
}

export const net = {
  fetch: (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => nativeFetch(url, init)
}
