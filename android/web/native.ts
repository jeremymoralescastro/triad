/**
 * The Android side of the app (Kotlin), as seen from the UI page.
 * Kotlin exposes `window.TriadNative` (calls into Android) and calls back into `window.__triadNative` (see host.ts).
 * Everything here is fire-and-forget or callback-based, because Android's JavaScript bridge only passes strings.
 */
export interface NativeApi {
  toEngine(json: string): void                       // deliver a message to the hidden YouTube Music page
  fetch(id: number, request: string): void           // HTTP request without browser CORS limits (lyrics, AI)
  state(json: string): void                          // now-playing info for the notification / lock screen
  showLogin(): void                                  // open Google sign-in
  signOut(): void                                    // forget the Google/YouTube login and reload the player
  importCookies(id: number): void                    // pick a cookies.txt file and sign in with it
  openExternal(url: string): void                    // open a link in the phone's browser
  setStatusBar(light: boolean): void                 // dark icons for light themes
  log(msg: string): void
  appVersion(): string
  discordAvailable?(): boolean                       // this build can show Discord status
  setDiscord?(on: boolean): void                     // show / hide "Listening to …" on Discord
  installUpdate?(url: string): void                  // download the new APK and open Android's installer
  batteryOk?(): boolean                              // Android won't put Triad to sleep in the background
  fixBattery?(): void                                // ask to let Triad run in the background
}

const real = (window as unknown as { TriadNative?: NativeApi }).TriadNative
export const native: NativeApi = real ?? {
  // running outside the app (a plain browser): log what would have happened, never throw
  toEngine: () => {}, fetch: () => {}, state: () => {}, showLogin: () => {}, signOut: () => {},
  importCookies: () => {}, openExternal: (u) => { window.open(u, '_blank') }, setStatusBar: () => {},
  log: (m) => console.log('[native]', m), appVersion: () => '0.0.0'
}
export const isApp = !!real

/* ---- request/response over the bridge ---- */
let seq = 0
const waiting = new Map<number, (json: string) => void>()
export function settle(id: number, json: string) { const f = waiting.get(id); if (f) { waiting.delete(id); f(json) } }
export function call<T>(start: (id: number) => void, timeoutMs: number, onTimeout: () => T): Promise<T> {
  return new Promise<T>((resolve) => {
    const id = ++seq
    const t = setTimeout(() => { if (waiting.delete(id)) resolve(onTimeout()) }, timeoutMs)
    waiting.set(id, (json) => { clearTimeout(t); try { resolve(JSON.parse(json) as T) } catch { resolve(onTimeout()) } })
    try { start(id) } catch { waiting.delete(id); clearTimeout(t); resolve(onTimeout()) }
  })
}

interface FetchReply { ok: boolean; status: number; body: string; error?: string }
/** fetch() through Android's own HTTP stack. Returns a normal Response (body as text). */
export async function nativeFetch(url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<Response> {
  if (!isApp) return fetch(url, init)                 // plain browser (testing): normal fetch
  const r = await call<FetchReply>((id) => native.fetch(id, JSON.stringify({ url, method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body ?? null })),
    30_000, () => ({ ok: false, status: 0, body: '', error: 'timed out' }))
  if (!r.status) throw new Error(r.error || 'network error')
  const status = r.status < 200 || r.status > 599 ? 500 : r.status
  return new Response([204, 205, 304].includes(status) ? null : r.body, { status })   // those statuses may not carry a body
}
