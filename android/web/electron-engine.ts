/**
 * What `import ... from 'electron'` means inside the hidden YouTube Music page on Android (the engine bundle aliases 'electron' here).
 * Kotlin exposes `window.TriadEngine` (post a message to the UI, run code in the page) and calls back into `window.__triadEngine`.
 */
type Listener = (event: unknown, ...args: any[]) => void
interface EngineBridge { post(json: string): void; exec(id: number, code: string): void }

const bridge = (window as unknown as { TriadEngine?: EngineBridge }).TriadEngine
const EVENT = Object.freeze({ sender: null })
const listeners = new Map<string, Set<Listener>>()
const replies = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
const execs = new Map<number, (v: unknown) => void>()
let seq = 0

export const post = (msg: unknown) => { try { bridge?.post(JSON.stringify(msg)) } catch (e) { console.error('[triad] post failed', e) } }

;(window as unknown as { __triadEngine: unknown }).__triadEngine = {
  /** Kotlin → this page: a message from the UI, or the answer to an invoke */
  receive(json: string) {
    let m: any
    try { m = JSON.parse(json) } catch { return }
    if (m?.kind === 'msg') {
      for (const h of listeners.get(m.ch) ?? []) { try { h(EVENT, ...(m.args ?? [])) } catch (e) { console.error('[triad] handler failed', m.ch, e) } }
    } else if (m?.kind === 'reply') {
      const p = replies.get(m.id); if (!p) return
      replies.delete(m.id)
      m.ok ? p.resolve(m.value) : p.reject(new Error(m.error ?? 'failed'))
    }
  },
  /** Kotlin → this page: the result of exec(), as JSON text ("null" when the code returned nothing) */
  execDone(id: number, json: string | null) {
    const f = execs.get(id); if (!f) return
    execs.delete(id)
    let v: unknown = null
    try { v = json == null ? null : JSON.parse(json) } catch { v = null }
    f(v)
  }
}

export const ipcRenderer = {
  send(channel: string, ...args: unknown[]) { post({ kind: 'msg', ch: channel, args }) },
  invoke(channel: string, ...args: unknown[]): Promise<any> {
    return new Promise((resolve, reject) => {
      const id = ++seq
      replies.set(id, { resolve, reject })
      setTimeout(() => { if (replies.delete(id)) reject(new Error(`${channel} timed out`)) }, 10_000)
      post({ kind: 'invoke', id, ch: channel, args })
    })
  },
  on(channel: string, h: Listener) { let s = listeners.get(channel); if (!s) listeners.set(channel, (s = new Set())); s.add(h); return ipcRenderer },
  off(channel: string, h: Listener) { listeners.get(channel)?.delete(h); return ipcRenderer },
  removeListener(channel: string, h: Listener) { return ipcRenderer.off(channel, h) }
}

/**
 * Electron runs these snippets in the page's main world. Here the page's security policy forbids eval, so Kotlin runs them
 * with WebView.evaluateJavascript (which the policy doesn't apply to) and hands the result back.
 */
export const webFrame = {
  executeJavaScript(code: string): Promise<any> {
    return new Promise((resolve) => {
      if (!bridge) { resolve(null); return }
      const id = ++seq
      execs.set(id, resolve)
      setTimeout(() => { if (execs.delete(id)) resolve(null) }, 5000)
      try { bridge.exec(id, code) } catch { execs.delete(id); resolve(null) }
    })
  }
}

export const contextBridge = {
  exposeInMainWorld(key: string, api: unknown) { (window as unknown as Record<string, unknown>)[key] = api }
}
