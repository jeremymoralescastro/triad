/**
 * Android "main process". On desktop, src/main/ipc.ts sits between the UI window and the hidden YouTube Music window.
 * On Android the UI page itself plays that role: this file answers the UI's requests (same channels as desktop),
 * and talks to the hidden YouTube Music WebView through Kotlin.
 *
 *   UI (React)  ──ipc.ts──▶  host.ts  ──TriadNative.toEngine──▶  Kotlin  ──▶  engine page (engine-entry.ts)
 *               ◀──────────          ◀──__triadNative.fromEngine──       ◀──
 */
import { CH, emptyState, type Command, type LoginStatus, type MainSettings, type PartyStatus, type PlayerState, type RpcMethod, type UpdateStatus } from '@shared/types'
import { cleanTitle } from '@shared/title'
import { getLyrics } from '../../src/main/lyrics'
import { party } from '../../src/main/party'
import { ipcMain, emitToUi } from './ipc'
import { call, native, nativeFetch, settle } from './native'
import { clearStats, getSettings, getStats, holdSessionSaves, loadSession, saveSession, setSettings, trackListening } from './persist'
import { aiStatus, hasAiKey, setAiKey, suggestPlaylist } from './ai'

const log = (m: string) => { console.log(m); try { native.log(m) } catch { /* ignore */ } }

/* ================================================================ player state ================================================================ */
let state: PlayerState = { ...emptyState, engineReady: true, backend: 'ytm' }
const publish = () => { emitToUi(CH.state, state); pushNative(state) }

/** "with Alice, Bob" while in a listening party (shown on Discord, like desktop) */
let partyWith = ''
/** now-playing info for Android's notification / lock screen: sent on any change that matters, and the position when it jumps */
let nativeKey = '', nativePos = 0, nativeAt = 0
function pushNative(s: PlayerState) {
  const key = JSON.stringify([s.videoId, s.title, s.artist, s.artwork, s.paused, Math.round(s.duration), s.adActive, s.likeStatus, partyWith])
  const now = Date.now()
  const expected = nativePos + (s.paused ? 0 : (now - nativeAt) / 1000) * (s.speed || 1)
  if (key === nativeKey && Math.abs(expected - s.currentTime) < 2.5 && now - nativeAt < 15_000) return
  nativeKey = key; nativePos = s.currentTime; nativeAt = now
  try {
    native.state(JSON.stringify({
      videoId: s.videoId ?? '', title: s.adActive ? 'Skipping an ad…' : (cleanTitle(s.title, s.artist) || s.title), artist: s.artist, album: s.album, artwork: s.artwork ?? '',
      paused: s.paused, position: s.currentTime, duration: s.duration, speed: s.speed || 1, liked: s.likeStatus === 'LIKE',
      ad: !!s.adActive, party: partyWith
    }))
  } catch { /* ignore */ }
}

/* ================================================================ link to the engine page ================================================================ */
// The engine page reloads on many song changes. Messages sent while it's between pages would be lost, so they wait in an outbox
// until the new page says hello (Kotlin tells us when a load starts).
let engineReady = false
let everReady = false
const outbox: string[] = []
let readyFallback: ReturnType<typeof setTimeout> | undefined
const toEngine = (channel: string, ...args: unknown[]) => {
  const msg = JSON.stringify({ kind: 'msg', ch: channel, args })
  if (engineReady) native.toEngine(msg)
  else { outbox.push(msg); if (outbox.length > 200) outbox.shift() }
}
const send = (cmd: Command) => toEngine(CH.engineCommand, cmd)

let currentPage = ''
function engineHello(page = '') {
  currentPage = page
  engineReady = true
  clearTimeout(readyFallback)
  for (const m of outbox.splice(0)) native.toEngine(m)
  for (const [id, p] of pending) if (READ_ONLY.has(p.method)) toEngine(CH.engineRpc, { id, method: p.method, args: p.args })   // asked while the page was changing: ask again
  if (!everReady) { everReady = true; startup() }
}
/** the engine page is going away (or a reload was started from here): hold messages until the next page says hello */
function engineLoading() {
  engineReady = false
  clearTimeout(readyFallback)
  readyFallback = setTimeout(() => { if (!engineReady) { log('[host] engine never said hello; sending anyway'); engineHello(currentPage) } }, 10_000)
}

/* ---- request/response with the engine (search, home, library …) ---- */
const READ_ONLY = new Set<RpcMethod>(['search', 'home', 'library', 'playlist', 'account', 'lyrics', 'artist', 'musicVideo', 'queue', 'suggest'])
let seq = 0
const pending = new Map<number, { method: RpcMethod; args: unknown; resolve: (v: unknown) => void; reject: (e: Error) => void; t: ReturnType<typeof setTimeout> }>()
ipcMain.handle(CH.rpc, (_e, method: RpcMethod, args: unknown) => new Promise((resolve, reject) => {
  const id = ++seq
  const t = setTimeout(() => { pending.delete(id); reject(new Error(`engine RPC "${method}" timed out`)) }, 25_000)
  pending.set(id, { method, args, resolve, reject, t })
  toEngine(CH.engineRpc, { id, method, args })
}))

/* ---- engine → host ---- */
type FromEngine =
  | { kind: 'hello'; page?: string; url?: string }
  | { kind: 'bye'; page?: string }
  | { kind: 'msg'; ch: string; args: any[] }
  | { kind: 'invoke'; id: number; ch: string; args: any[] }
function fromEngine(json: string) {
  let m: FromEngine
  try { m = JSON.parse(json) } catch { return }
  if (m.kind === 'hello') return engineHello(m.page)
  if (m.kind === 'bye') { if (!m.page || m.page === currentPage) engineLoading(); return }
  if (m.kind === 'invoke') {                                       // the engine asking us something (only settings today)
    const reply = (ok: boolean, value?: unknown, error?: string) => native.toEngine(JSON.stringify({ kind: 'reply', id: m.id, ok, value, error }))
    if (m.ch === CH.settingsGet) reply(true, getSettings())
    else reply(false, undefined, `no handler for ${m.ch}`)
    return
  }
  if (m.kind !== 'msg') return
  const a = m.args ?? []
  switch (m.ch) {
    case CH.engineState: return onEngineState(a[0] as Partial<PlayerState>)
    case CH.engineLog: return log(`[engine] ${a[0]}`)
    case CH.engineRpcResult: {
      const r = a[0] as { id: number; ok: boolean; data?: unknown; error?: string }
      const p = pending.get(r?.id); if (!p) return
      clearTimeout(p.t); pending.delete(r.id)
      return r.ok ? p.resolve(r.data) : p.reject(new Error(r.error ?? 'engine error'))
    }
  }
}

let staleSince = 0
function onEngineState(patch: Partial<PlayerState>) {
  if (!patch || typeof patch !== 'object') return
  // while an ad is being skipped, keep showing the song (its time, artwork, title) instead of the ad's
  if (patch.adActive) patch = { adActive: true, loggedIn: patch.loggedIn ?? state.loggedIn }
  // On a song change YouTube Music switches the video first and updates the song info a moment later. Until it does, the "new"
  // song still has the old title / artwork / 0:00: wait for the real info instead of flashing the old song as the new one.
  if (patch.videoId && state.videoId && patch.videoId !== state.videoId && patch.title && patch.title === state.title) {
    staleSince ||= Date.now()
    if (Date.now() - staleSince < 4000) {
      const { videoId: _v, title: _t, artist: _a, album: _al, albumId: _ai, artwork: _w, likeStatus: _l, currentTime: _c, duration: _d, paused: _p, ...rest } = patch
      patch = rest
    }
  } else staleSince = 0
  // same song, but the page briefly has no info for it (it reloaded, or the player is between states): keep what we know
  if (!patch.videoId || patch.videoId === state.videoId) {
    if (!patch.artwork && state.artwork) delete patch.artwork
    if (!patch.title && state.title) { delete patch.title; delete patch.artist }
    if (!patch.duration && state.duration) delete patch.duration
  }
  state = { ...state, ...patch, backend: 'ytm', engineReady: true }
  trackListening(state)
  saveSession(state)
  try { party.onLocalState(state) } catch (e) { log(`[party] ${e}`) }
  checkLogin()
  publish()
}

/* ================================================================ commands ================================================================ */
let volTimer: ReturnType<typeof setTimeout> | undefined
ipcMain.on(CH.command, (_e, cmd: Command) => {
  send(cmd)
  if (cmd.type === 'volume' && cmd.value > 0) {
    clearTimeout(volTimer); const v = Math.round(cmd.value * 10) / 10
    volTimer = setTimeout(() => setSettings({ volume: v }), 500)
  }
})
ipcMain.handle(CH.getState, () => state)

/** buttons on the notification, lock screen, headphones, car … */
function media(action: string, arg?: number) {
  switch (action) {
    case 'play': if (state.paused) send({ type: 'togglePlay' }); return
    case 'pause': case 'stop': if (!state.paused) send({ type: 'togglePlay' }); return
    case 'toggle': return send({ type: 'togglePlay' })
    case 'next': return send({ type: 'next' })
    case 'previous': return send({ type: 'previous' })
    case 'seek': if (typeof arg === 'number' && isFinite(arg)) send({ type: 'seek', seconds: Math.max(0, arg) }); return
    case 'like': return send({ type: 'like' })
  }
}

/* ================================================================ sign in / out ================================================================ */
const status = (s: LoginStatus) => emitToUi(CH.loginStatus, s)
let verifyUntil = 0
function verifyLogin() {
  status({ kind: 'importing' })
  verifyUntil = Date.now() + 25_000
  setTimeout(() => { if (verifyUntil && !state.loggedIn) { verifyUntil = 0; status({ kind: 'failed', message: 'Signed in, but YouTube Music didn’t accept the session. Try again, or use a cookies.txt file.' }) } }, 25_000)
}
function checkLogin() { if (verifyUntil && state.loggedIn) { verifyUntil = 0; status({ kind: 'done' }) } }
const startLogin = () => { status({ kind: 'waiting', browser: 'Google' }); native.showLogin() }
ipcMain.on(CH.showLogin, startLogin)
ipcMain.on(CH.signIn, startLogin)
ipcMain.on(CH.cancelSignIn, () => status({ kind: 'idle' }))
/** Kotlin: the sign-in screen closed (ok = it reached YouTube Music signed in) */
function loginDone(ok: boolean) { if (ok) { engineLoading(); verifyLogin() } else status({ kind: 'idle' }) }

ipcMain.handle(CH.signOut, () => {
  engineLoading()
  native.signOut()
  state = { ...emptyState, engineReady: true, backend: 'ytm', loggedIn: false, volume: state.volume }
  publish()
  status({ kind: 'idle' })
})

ipcMain.handle(CH.importCookies, async () => {
  const r = await call<{ ok: boolean; count?: number; message?: string } | null>((id) => native.importCookies(id), 10 * 60_000, () => null)
  if (r?.ok) { engineLoading(); verifyLogin() }
  return r
})

/* ================================================================ everything else the UI asks for ================================================================ */
ipcMain.handle(CH.stats, () => getStats())
ipcMain.handle(CH.clearHistory, () => { clearStats() })
ipcMain.handle(CH.lyrics, (_e, q: { title: string; artist: string; duration?: number }) => getLyrics(q).catch((err) => { log(`[lyrics] ${err}`); return null }))

const EXTERNAL_OK = /^https:\/\/((www\.)?genius\.com|console\.anthropic\.com|github\.com\/jeremymoralescastro\/triad|music\.youtube\.com|(www\.)?youtube\.com)\//
ipcMain.on(CH.openExternal, (_e, url: string) => { if (typeof url === 'string' && EXTERNAL_OK.test(url)) native.openExternal(url) })
ipcMain.on(CH.titleBar, (_e, light: boolean) => native.setStatusBar(!!light))
ipcMain.handle(CH.setBackend, () => { /* SoundCloud isn't in the Android version yet */ })
ipcMain.on(CH.videoOpen, () => { /* music video pane: desktop only */ })
ipcMain.on(CH.videoClose, () => {})

const eqGains = () => { const c = getSettings(); return c.eqEnabled ? c.eq : c.eq.map(() => 0) }
const discordAvailable = () => { try { return !!native.discordAvailable?.() } catch { return false } }
const applyDiscord = () => { try { native.setDiscord?.(getSettings().discord) } catch { /* ignore */ } }
ipcMain.handle(CH.settingsGet, () => ({ ...getSettings(), discordBuiltIn: true, discordAvailable: discordAvailable() }))
ipcMain.handle(CH.settingsSet, (_e, patch: Partial<MainSettings>) => {
  const next = setSettings(patch ?? {})
  if (patch?.eq || (patch && 'eqEnabled' in patch)) send({ type: 'eq', gains: eqGains() })
  if (patch && 'discord' in patch) applyDiscord()
  return { ...next, discordBuiltIn: true, discordAvailable: discordAvailable() }
})

ipcMain.handle(CH.aiStatus, () => aiStatus())
ipcMain.handle(CH.aiKey, (_e, op?: { set?: string }) => { if (op && typeof op.set === 'string') setAiKey(op.set); return hasAiKey() })
ipcMain.handle(CH.aiSuggest, (_e, a: { prompt: string; count: number }) => suggestPlaylist(String(a?.prompt ?? '').slice(0, 500), Number(a?.count)))

/* ---- listening party (same relay as desktop, so phones and computers can be in one party) ---- */
party.configure({
  send, backend: () => 'ytm',
  emit: (s: PartyStatus) => {
    emitToUi(CH.partyStatus, s)
    const who = s.role === 'host' ? (s.names ?? []) : s.role === 'guest' && s.hostName ? [s.hostName] : []
    const w = who.length ? 'with ' + (who.length > 3 ? `${who.slice(0, 3).join(', ')} +${who.length - 3}` : who.join(', ')) : ''
    if (w !== partyWith) { partyWith = w; pushNative(state) }
  }
})
const cleanName = (n?: string) => String(n ?? '').replace(/[\u0000-\u001f]/g, '').slice(0, 40)
ipcMain.handle(CH.partyHost, (_e, name?: string) => party.host(cleanName(name)))
ipcMain.handle(CH.partyJoin, (_e, code: string, name?: string) => party.join(String(code ?? ''), cleanName(name)))
ipcMain.handle(CH.partyLeave, () => party.leave())
ipcMain.handle(CH.partyGet, () => party.status())

/* ---- updates: Android can't replace itself silently; check GitHub and point to the download ---- */
const version = () => { try { return native.appVersion() || '0.0.0' } catch { return '0.0.0' } }
let upd: UpdateStatus = { state: 'idle', current: version() }
const setUpd = (s: UpdateStatus) => { upd = s; emitToUi(CH.updateStatus, s) }
const newer = (a: string, b: string) => {                 // is a > b (dotted numbers)
  const x = a.split('.').map((n) => parseInt(n, 10) || 0), y = b.split('.').map((n) => parseInt(n, 10) || 0)
  for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0) }
  return false
}
async function checkUpdates(): Promise<UpdateStatus> {
  setUpd({ state: 'checking', current: version() })
  try {
    const res = await nativeFetch('https://api.github.com/repos/jeremymoralescastro/triad/releases?per_page=15', { headers: { accept: 'application/vnd.github+json', 'user-agent': 'Triad-Android' } })
    if (!res.ok) throw new Error(`GitHub said ${res.status}`)
    const list = (await res.json()) as { tag_name: string; html_url: string; draft: boolean; assets: { name: string; browser_download_url: string }[] }[]
    const rel = list.find((r) => !r.draft && r.assets?.some((a) => /\.apk$/i.test(a.name)))
    const latest = rel?.tag_name.replace(/^(android-)?v/i, '') ?? ''               // tags look like android-v0.2.0
    const apk = rel?.assets.find((a) => /\.apk$/i.test(a.name))?.browser_download_url
    setUpd(rel && newer(latest, version())
      ? { state: native.installUpdate && apk ? 'ready' : 'available', current: version(), version: latest, url: rel.html_url, apk }
      : { state: 'current', current: version() })
  } catch (e) {
    setUpd({ state: 'error', current: version(), message: String((e as Error).message ?? e) })
  }
  return upd
}
ipcMain.handle(CH.updateGet, () => upd)
ipcMain.handle(CH.updateCheck, () => checkUpdates())
// Android: download the new version and open the installer (falls back to the release page)
ipcMain.handle(CH.updateInstall, () => {
  if (upd.apk && native.installUpdate) { native.installUpdate(upd.apk); setUpd({ ...upd, state: 'downloading', percent: 0 }) }
  else if (upd.url) native.openExternal(upd.url)
})
function updateEvent(st: string, percent: number, message: string) {
  if (st === 'downloading') setUpd({ ...upd, state: 'downloading', percent })
  else if (st === 'installing') setUpd({ ...upd, state: 'ready', percent: 100, message: 'Opening the installer…' })
  else setUpd({ ...upd, state: 'ready', message: message || undefined })        // error / permission: let them tap Install again
}

/* ================================================================ startup ================================================================ */
function startup() {
  send({ type: 'eq', gains: eqGains() })
  applyDiscord()
  const last = loadSession()
  if (last?.videoId && !state.videoId) {                 // reopen the last song, paused at the same spot
    holdSessionSaves()
    const play = new URLSearchParams(location.search).get('autoplay') === '1'      // opened from the widget's play button
    setTimeout(() => send({ type: 'resume', videoId: last.videoId, playlistId: last.playlistId ?? undefined, seconds: last.currentTime, play }), 800)
    // your own "Playing next" queue comes back too, once the song is in place
    const queue = (last.queue ?? []).filter((x) => x?.videoId && x.videoId !== last.videoId)
    if (queue.length) setTimeout(() => { if (!(state.userQueue ?? []).length) for (const item of queue) send({ type: 'queueAdd', item, next: false }) }, 7000)
  }
  setTimeout(() => { void checkUpdates() }, 8000)
}

/* ================================================================ Kotlin → here ================================================================ */
declare global { interface Window { __triadNative?: unknown; __triadBack?: () => boolean } }
window.__triadNative = {
  fromEngine,
  engineLoading,
  media,
  loginDone,
  settle,                                                  // answers to fetch
  updateEvent,                                             // in-app update download progress
  /** the status bar / camera cut-out / navigation bar sizes, in CSS pixels: the page keeps its buttons clear of them */
  insets: (top: number, right: number, bottom: number, left: number) => {
    const r = document.documentElement.style
    r.setProperty('--sat', `${top}px`); r.setProperty('--sar', `${right}px`); r.setProperty('--sab', `${bottom}px`); r.setProperty('--sal', `${left}px`)
  },
  /** Android back button: true = the UI handled it (closed a panel, went back a page) */
  back: (): boolean => { try { return !!window.__triadBack?.() } catch { return false } }
}
engineLoading()                                            // the engine page is (re)loading as the app starts
log(`[host] ready (Triad ${version()})`)
