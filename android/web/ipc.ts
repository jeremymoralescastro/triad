/**
 * A stand-in for Electron's IPC inside the Android UI page. On desktop the UI talks to a separate main process;
 * on Android that "main process" (host.ts) runs in the same page, so invoke/send are plain function calls.
 */
type Fn = (...args: any[]) => any
type Listener = (event: unknown, ...args: any[]) => void

const invokeHandlers = new Map<string, Fn>()
const sendHandlers = new Map<string, Fn>()
const subs = new Map<string, Set<Listener>>()
const EVENT = Object.freeze({ sender: null })

/** host side (like Electron's ipcMain) */
export const ipcMain = {
  handle(channel: string, fn: (event: unknown, ...args: any[]) => any) { invokeHandlers.set(channel, (...a) => fn(EVENT, ...a)) },
  on(channel: string, fn: (event: unknown, ...args: any[]) => void) { sendHandlers.set(channel, (...a) => fn(EVENT, ...a)) }
}
/** host → UI (like webContents.send) */
export function emitToUi(channel: string, ...args: unknown[]) {
  for (const h of subs.get(channel) ?? []) { try { h(EVENT, ...args) } catch (e) { console.error('[ipc] listener failed', channel, e) } }
}

/** UI side (like Electron's ipcRenderer) */
export const ipcRenderer = {
  invoke(channel: string, ...args: unknown[]): Promise<any> {
    const h = invokeHandlers.get(channel)
    if (!h) return Promise.reject(new Error(`No handler registered for '${channel}'`))
    try { return Promise.resolve(h(...args)) } catch (e) { return Promise.reject(e) }
  },
  send(channel: string, ...args: unknown[]) {
    const h = sendHandlers.get(channel)
    if (!h) { console.log('[ipc] nothing handles', channel); return }
    try { const r = h(...args); if (r && typeof r.catch === 'function') r.catch((e: unknown) => console.error('[ipc]', channel, e)) } catch (e) { console.error('[ipc]', channel, e) }
  },
  on(channel: string, h: Listener) { let s = subs.get(channel); if (!s) subs.set(channel, (s = new Set())); s.add(h); return ipcRenderer },
  off(channel: string, h: Listener) { subs.get(channel)?.delete(h); return ipcRenderer },
  removeListener(channel: string, h: Listener) { return ipcRenderer.off(channel, h) }
}
