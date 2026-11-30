/**
 * Android versions of the desktop main-process stores (src/main/settings.ts, session.ts, stats.ts).
 * Same logic, but kept in the app's private localStorage instead of JSON files in the user's data folder.
 */
import type { MainSettings, PlayerState, QueueItem, StatsResult } from '@shared/types'

const read = <T,>(key: string, fallback: T): T => { try { const raw = localStorage.getItem(key); return raw ? (JSON.parse(raw) as T) : fallback } catch { return fallback } }
const write = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)) } catch (e) { console.log('[persist] save failed', key, String(e)) } }

/* ---------------- settings ---------------- */
const SETTINGS = 'triad:main-settings'
const defaults: MainSettings = { launchAtLogin: false, hotkeys: false, trackHistory: true, eq: [0, 0, 0, 0, 0, 0, 0, 0], eqEnabled: true, volume: 100, discord: true, discordClientId: '', backend: 'ytm' }
let cur: MainSettings | null = null
export function getSettings(): MainSettings {
  if (!cur) cur = { ...defaults, ...read<Partial<MainSettings>>(SETTINGS, {}) }
  return cur
}
export function setSettings(patch: Partial<MainSettings>): MainSettings {
  cur = { ...getSettings(), ...patch }
  write(SETTINGS, cur)
  return cur
}

/* ---------------- last song + position (reopened paused on the next start) ---------------- */
export interface Snap { videoId: string; playlistId: string | null; title: string; artist: string; artwork: string | null; currentTime: number; duration: number; queue?: QueueItem[] }
const SESSION = 'triad:last-session'
export const loadSession = (): Snap | null => read<Snap | null>(SESSION, null)
let lastSave = 0, lastPaused = true, holdUntil = 0, lastQueue = '[]'
export const holdSessionSaves = (ms = 15_000) => { holdUntil = Date.now() + ms }
export function saveSession(s: PlayerState) {
  if (!s.videoId || !s.title || s.adActive) return
  const now = Date.now()
  if (now < holdUntil && s.paused) return
  const pausedChanged = s.paused !== lastPaused
  lastPaused = s.paused
  const q = JSON.stringify((s.userQueue ?? []).map((x) => x.videoId))
  const queueChanged = q !== lastQueue
  lastQueue = q
  if (!pausedChanged && !queueChanged && now - lastSave < 4000) return
  lastSave = now
  const nearEnd = s.duration > 0 && s.duration - s.currentTime < 10
  write(SESSION, { videoId: s.videoId, playlistId: s.playlistId, title: s.title, artist: s.artist, artwork: s.artwork, currentTime: nearEnd ? 0 : s.currentTime, duration: s.duration, queue: (s.userQueue ?? []).slice(0, 100) } satisfies Snap)
}

/* ---------------- listening history ("Your most played") ---------------- */
interface Db {
  songs: Record<string, { videoId: string; title: string; artist: string; artwork: string | null; plays: number }>
  artists: Record<string, { name: string; plays: number; artwork: string | null }>
}
const STATS = 'triad:listening'
let db: Db | null = null
const load = (): Db => (db ??= read<Db>(STATS, { songs: {}, artists: {} }))
/** "A, B & C" → "A" (primary artist); keeps "Tyler, The Creator" together. */
const primaryArtist = (a: string) => a.split(/\s*(?:,(?!\s*the\b)|&| x | feat\.?| ft\.?)\s*/i)[0].trim()

/* ---------------- recently played (Home's quick tiles) ---------------- */
const RECENT = 'triad:recent'
type Recent = NonNullable<StatsResult['recent']>[number]
let recent: Recent[] | null = null
const loadRecent = (): Recent[] => (recent ??= read<Recent[]>(RECENT, []))
function noteRecent(s: PlayerState) {
  if (!s.videoId || !s.title) return
  const list = loadRecent().filter((r) => r.videoId !== s.videoId)
  list.unshift({ videoId: s.videoId, title: s.title, artist: s.artist, artwork: s.artwork })
  recent = list.slice(0, 24)
  write(RECENT, recent)
}

let curId = '', acc = 0, lastT = 0, counted = false, recentNoted = false
/** A song counts as played after 30 s of real listening (or half of it, for short songs). */
export function trackListening(s: PlayerState) {
  if (!getSettings().trackHistory) return
  if (!s.videoId || s.adActive) return
  if (s.videoId !== curId) { curId = s.videoId; acc = 0; lastT = s.currentTime; counted = false; recentNoted = false; return }
  if (s.paused) { lastT = s.currentTime; return }
  const d = s.currentTime - lastT
  if (d > 0 && d < 2) acc += d
  else if (counted && d < -5) { acc = 0; counted = false }
  lastT = s.currentTime
  if (!recentNoted && acc >= 8 && s.title) { recentNoted = true; noteRecent(s) }      // 8 s in: it counts as "recently played"
  if (counted || !s.title) return
  if (acc < Math.min(30, (s.duration || 60) * 0.5)) return
  counted = true
  const d_ = load()
  const song = d_.songs[s.videoId] ??= { videoId: s.videoId, title: s.title, artist: s.artist, artwork: s.artwork, plays: 0 }
  song.plays++; song.title = s.title; song.artist = s.artist; song.artwork = s.artwork ?? song.artwork
  const name = primaryArtist(s.artist)
  if (name) {
    const a = d_.artists[name.toLowerCase()] ??= { name, plays: 0, artwork: null }
    a.plays++; a.artwork = s.artwork ?? a.artwork
  }
  write(STATS, d_)
}
export function getStats(): StatsResult {
  const d = load()
  return {
    songs: Object.values(d.songs).sort((a, b) => b.plays - a.plays).slice(0, 12),
    artists: Object.values(d.artists).sort((a, b) => b.plays - a.plays).slice(0, 12),
    recent: loadRecent().slice(0, 12)
  }
}
export function clearStats() { db = { songs: {}, artists: {} }; write(STATS, db); recent = []; write(RECENT, recent) }
