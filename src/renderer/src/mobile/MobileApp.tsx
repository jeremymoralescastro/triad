import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as RMouseEvent, type ReactNode, type TouchEvent as RTouchEvent } from 'react'
import { ArrowLeft, Disc3, Ellipsis, Heart, House, Library, ListMusic, MessageSquareQuote, Pause, Play, Repeat, Repeat1, Search as SearchIcon, Settings as Gear, Shuffle, SkipBack, SkipForward, X } from 'lucide-react'
import { create } from 'zustand'
import type { Item, QueueItem } from '@shared/types'
import { fmt, usePlayer } from '@/lib/store'
import { useRpc } from '@/lib/useRpc'
import { openAlbum, openArtist, openSongMenu, openTarget, toast, type View } from '@/lib/view'
import { cleanTitle } from '@/lib/title'
import { Wallpaper } from '@/components/Wallpaper'
import { Thumb, fixUrl } from '@/components/Thumb'
import { hiRes } from '@/lib/art'
import { haptic } from '@/lib/haptics'
import { SearchBox } from '@/components/SearchBox'
import { PartyButton } from '@/components/PartyButton'
import { HomeStats } from '@/components/HomeStats'
import { LibraryPanel } from '@/components/LibraryPanel'
import { LyricsPanel } from '@/components/LyricsPanel'
import { useUpcoming } from '@/components/QueueBar'
import { PlaybackMenu } from '@/components/PlaybackMenu'
import { seekTo, useLiveTime } from '@/components/ScrubBar'
import { SettingsDialog } from '@/components/SettingsDialog'
import { SongMenuHost } from '@/components/SongMenu'
import { ShelfView } from '@/views/ShelfView'
import { ArtistView } from '@/views/ArtistView'
import { PlaylistView } from '@/views/PlaylistView'
import { ErrorBoundary } from './ErrorBoundary'
import { Welcome, openWelcome, useFirstRunWelcome } from './Welcome'
import { HomeNotices } from './HomeNotices'
import { usePullToRefresh, useRowSwipe } from './gestures'

type Tab = 'home' | 'search' | 'library'
type Pane = 'song' | 'lyrics' | 'queue'
const cmd = (c: Parameters<typeof window.ytm.command>[0]) => {
  if (c.type === 'like') haptic('confirm')
  else if (c.type === 'togglePlay' || c.type === 'next' || c.type === 'previous' || c.type === 'shuffle' || c.type === 'repeat') haptic('light')
  return window.ytm.command(c)
}
const greeting = () => {
  const h = new Date().getHours()
  return h < 5 ? 'Still up?' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
}

/** the last skip: which way it went (artwork slides in from that side) and which song it left (until the next one shows up) */
const useSkip = create<{ dir: 'next' | 'prev'; from: string | null; at: number; fromTime: number }>(() => ({ dir: 'next', from: null, at: 0, fromTime: 0 }))
window.ytm.onCommand?.((c) => {
  if (c.type !== 'next' && c.type !== 'previous' && c.type !== 'playTrack') return
  const s = usePlayer.getState()
  // "previous" a few seconds into a song just restarts it (same song, so nothing to wait for), like replaying the same track
  const same = (c.type === 'playTrack' && c.videoId === s.videoId) || (c.type === 'previous' && s.currentTime > 3)
  useSkip.setState({ dir: c.type === 'previous' ? 'prev' : 'next', from: same ? null : s.videoId, at: Date.now(), fromTime: s.currentTime })
})
/** true while a skip is on its way and the screen still shows the song it left */
function useSkipPending() {
  const vid = usePlayer((s) => s.videoId)
  const t = usePlayer((s) => s.currentTime)
  const playing = usePlayer((s) => !s.paused)
  const { from, at, fromTime } = useSkip()
  const [, tick] = useState(0)
  const age = Date.now() - at
  // not waiting any more if the song jumped back to its start (it restarted) or simply carried on playing (the skip didn't happen)
  const settled = t < fromTime - 2 || (playing && age > 2500 && t > fromTime + 2.5)
  const pending = !!from && from === vid && age < 8000 && !settled
  useEffect(() => { if (pending) { const t = setTimeout(() => tick((n) => n + 1), 8000 - (Date.now() - at)); return () => clearTimeout(t) } }, [pending, at])
  return pending
}

/** Screens that the Android back button should close, newest last (Now Playing, settings, sign-in). */
const backHandlers: (() => void)[] = []
function useBack(active: boolean, close: () => void) {
  useEffect(() => {
    if (!active) return
    const f = () => close()
    backHandlers.push(f)
    return () => { const i = backHandlers.lastIndexOf(f); if (i >= 0) backHandlers.splice(i, 1) }
  }, [active])                                                    // eslint-disable-line react-hooks/exhaustive-deps
}
/** small pop-ups from the shared desktop components (song menu, party, speed & effects, account): they close on a tap outside */
const POPUP = '.menu-pop:not([aria-label="Settings"]):not([aria-label="Sign in"])'

/** wide screens (an unfolded Fold, tablets, landscape): library beside the content, Now Playing in two columns */
function useWide() {
  const q = '(min-width: 720px)'
  const [wide, setWide] = useState(() => matchMedia(q).matches)
  useEffect(() => { const m = matchMedia(q); const f = () => setWide(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f) }, [])
  return wide
}

/**
 * Triad on a phone: the desktop views (home, search, artist, playlist, library, lyrics, queue, settings) in a touch layout,
 * with tabs at the bottom, a mini player above them, and a full-screen Now Playing sheet.
 */
export function MobileApp() {
  const wide = useWide()
  const [tab, setTab] = useState<Tab>('home')
  const [stack, setStack] = useState<View[]>([])                 // artist / album / playlist pages opened on top of the tab
  const [query, setQuery] = useState('')
  const [submitted, setSubmitted] = useState('')
  const [sheet, setSheet] = useState<Pane | null>(null)          // Now Playing (and which part of it)
  const [settings, setSettings] = useState(false)
  const motion = useRef<'push' | 'pop' | 'tab'>('tab')            // how the next page change animates
  const notice = usePlayer((s) => s.notice)
  useEffect(() => { if (notice) toast(notice.slice(notice.indexOf('|') + 1)) }, [notice])
  const scroller = useRef<HTMLDivElement>(null)
  const [scrolled, setScrolled] = useState(false)

  const top = stack[stack.length - 1]
  const push = (v: View) => { motion.current = 'push'; setStack((s) => [...s, v]); setSheet(null) }
  const pop = () => { motion.current = 'pop'; setStack((s) => s.slice(0, -1)) }
  const open = (it: Item) => { const v = openTarget(it); if (v) push(v) }
  const goTab = (t: Tab) => {
    if (t === tab && !stack.length) { scroller.current?.scrollTo({ top: 0, behavior: 'smooth' }); return }
    haptic('tick'); motion.current = 'tab'; setStack([]); setTab(t)
  }
  useLayoutEffect(() => { scroller.current?.scrollTo({ top: 0 }); setScrolled(false) }, [top, tab])
  useEffect(() => { if (wide && tab === 'library') setTab('home') }, [wide, tab])

  // open an artist / album from anywhere (song menu, player, lyrics …)
  useEffect(() => {
    const h = (e: Event) => { const a = (e as CustomEvent<{ name: string; browseId?: string }>).detail; push({ name: 'artist', browseId: a.browseId, artistName: a.name }) }
    window.addEventListener('triad:open-artist', h); return () => window.removeEventListener('triad:open-artist', h)
  }, [])
  useEffect(() => {
    const h = async (e: Event) => {
      const a = (e as CustomEvent<{ title: string; artist?: string; browseId?: string }>).detail
      if (a.browseId) return push({ name: 'playlist', browseId: a.browseId, title: a.title, subtitle: a.artist ? `Album · ${a.artist}` : 'Album' })
      try {
        const shelves = await window.ytm.rpc('search', { query: `${a.title} ${a.artist ?? ''}`.trim() })
        const items = shelves.flatMap((s) => s.items).filter((i) => i.kind === 'album')
        const hit = items.find((i) => i.title.toLowerCase() === a.title.toLowerCase()) ?? items[0]
        const v = hit && openTarget(hit)
        if (v) push(v); else toast(`Couldn’t find the album “${a.title}”`)
      } catch { toast(`Couldn’t find the album “${a.title}”`) }
    }
    window.addEventListener('triad:open-album', h); return () => window.removeEventListener('triad:open-album', h)
  }, [])

  // Android's back button: close what's on top, go back a page, then to Home; only after that does the app go to the background
  useBack(sheet !== null, () => setSheet(null))
  useBack(settings, () => setSettings(false))
  const backState = useRef({ stack, tab })
  backState.current = { stack, tab }
  useEffect(() => {
    window.__triadBack = () => {
      const s = backState.current
      if (window.__triadWelcomeBack?.()) return true
      if (document.querySelector(POPUP)) { document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); return true }
      if (backHandlers.length) { backHandlers[backHandlers.length - 1](); return true }
      if (s.stack.length) { motion.current = 'pop'; setStack((st) => st.slice(0, -1)); return true }
      if (s.tab !== 'home') { motion.current = 'tab'; setTab('home'); return true }
      return false
    }
    return () => { window.__triadBack = undefined }
  }, [])

  useLongPress()
  useRowSwipe()
  useFirstRunWelcome()
  useEffect(() => {                                              // the launch screen (in android.html) fades away once the app is drawn
    const el = document.getElementById('splash'); if (!el) return
    const t = setTimeout(() => { el.classList.add('splash-out'); setTimeout(() => el.remove(), 600) }, 450)
    return () => clearTimeout(t)
  }, [])
  const [refreshN, setRefreshN] = useState(0)
  const pull = usePullToRefresh(scroller, () => setRefreshN((n) => n + 1))
  const [filter, setFilter] = useState('All')

  const title = tab === 'home' ? greeting() : tab === 'search' ? 'Search' : 'Library'
  const pageKey = top ? `${stack.length}:${top.name}:${top.name === 'artist' ? top.browseId ?? top.artistName : top.browseId}` : `tab:${tab}`
  const tabs = (wide ? [['home', 'Home', House], ['search', 'Search', SearchIcon]] : [['home', 'Home', House], ['search', 'Search', SearchIcon], ['library', 'Library', Library]]) as [Tab, string, typeof House][]

  // keep "what plays next" loaded (and its artwork downloaded), so pressing Next shows the next song instantly
  const { next } = useUpcoming()
  useEffect(() => { if (next?.thumbnail) for (const px of [160, 1080]) { const i = new Image(); i.referrerPolicy = 'no-referrer'; i.src = hiRes(next.thumbnail, px) } }, [next?.thumbnail])
  useEffect(() => {                                              // and its lyrics, so they're there the moment it starts
    if (!next?.title) return
    const t = setTimeout(() => { window.ytm.lyrics({ title: next.title, artist: next.artist }).catch(() => {}) }, 2500)
    return () => clearTimeout(t)
  }, [next?.videoId])

  return (
    <div className="relative h-full overflow-hidden">
      <Wallpaper />

      <div className="absolute inset-0 flex safe-x">
        {wide && (
          <aside className="relative z-10 flex w-[320px] shrink-0 flex-col aside-pad pl-2">
            <ErrorBoundary><LibraryPanel view={top ?? { name: 'home' }} go={(v) => { setStack([v]); motion.current = 'push' }} wide /></ErrorBoundary>
          </aside>
        )}

        <div className="relative min-w-0 flex-1">
          <main className="absolute inset-0">
            {(
              <div ref={scroller} onScroll={(e) => { const y = (e.currentTarget as HTMLDivElement).scrollTop > 8; if (y !== scrolled) setScrolled(y) }} className="scroll-area h-full overflow-y-auto overflow-x-hidden">
                {pull}
                <div key={`${pageKey}:${refreshN}`} className={`page-pad relative px-4 ${motion.current === 'push' ? 'pg-push' : motion.current === 'pop' ? 'pg-pop' : 'pg-tab'}`}>
                  {top && (top.name === 'playlist' || top.name === 'artist') &&
                    <div aria-hidden className="hero-glow pointer-events-none absolute inset-x-0 top-0 h-[520px]" />}
                  <div className="relative">
                    <ErrorBoundary key={`${pageKey}:${refreshN}`}>
                      {top?.name === 'artist' && <ArtistView browseId={top.browseId} name={top.artistName} onOpen={open} />}
                      {top?.name === 'playlist' && <PlaylistView view={top} onOpen={open} />}
                      {!top && tab === 'library' && <LibraryPanel view={{ name: 'home' }} go={push} wide bare />}
                      {!top && tab === 'home' && (<><HomeNotices /><HomeStats /><ShelfView method="home" args={undefined} onOpen={open} /></>)}
                      {!top && tab === 'search' && (<>
                        <div className="relative z-20 mb-5"><SearchBox query={query} setQuery={setQuery} onSubmit={(q) => { setSubmitted(q); setFilter('All') }} /></div>
                        {submitted && (
                          <div className="no-scrollbar -mx-4 mb-5 flex gap-2 overflow-x-auto px-4">
                            {['All', 'Songs', 'Albums', 'Artists', 'Playlists', 'Videos'].map((f) => (
                              <button key={f} onClick={() => { haptic('tick'); setFilter(f) }} aria-pressed={filter === f}
                                className={`tap h-9 shrink-0 rounded-full px-4 text-[14px] font-semibold transition-colors duration-200 ${filter === f ? 'bg-white text-black' : 'chip text-white/85'}`}>{f}</button>
                            ))}
                          </div>
                        )}
                        {submitted
                          ? <ShelfView key={submitted} method="search" args={{ query: submitted }} onOpen={open} empty={`No results for “${submitted}”.`} only={filter === 'All' ? undefined : filter} />
                          : <SearchHint />}
                      </>)}
                    </ErrorBoundary>
                  </div>
                </div>
              </div>
            )}
          </main>

          <header className={`top-bar safe-top pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center gap-2 px-4 pb-3 ${scrolled ? 'top-bar-on' : ''}`}>
            <div className="pointer-events-auto flex min-w-0 flex-1 items-center gap-2">
              {top ? (
                <button onClick={pop} aria-label="Back" className="chip tap grid size-10 shrink-0 place-items-center rounded-full text-white"><ArrowLeft size={20} /></button>
              ) : <h1 key={title} className="title-in truncate text-[30px] font-extrabold tracking-tight">{title}</h1>}
              <div className="ml-auto flex shrink-0 items-center gap-2">
                <PartyButton />
                <MobileAccount onSettings={() => setSettings(true)} />
              </div>
            </div>
          </header>
        </div>
      </div>

      <div className="bottom-dock pointer-events-none absolute inset-x-0 bottom-0 z-30">
        <div className="pointer-events-auto"><MiniPlayer onOpen={(p) => setSheet(p)} /></div>
        <nav className="pointer-events-auto safe-bottom safe-x" aria-label="Sections">
          <div className="grid h-[54px]" style={{ gridTemplateColumns: `repeat(${tabs.length}, 1fr)` }}>
            {tabs.map(([k, label, Icon]) => {
              const on = tab === k && !top
              return (
                <button key={k} onClick={() => goTab(k)} aria-current={on ? 'page' : undefined}
                  className={`flex flex-col items-center justify-center gap-1 text-[10.5px] font-semibold tracking-wide transition-colors duration-200 ${tab === k ? 'text-accent' : 'text-white/45'}`}>
                  <Icon size={24} strokeWidth={tab === k ? 2.3 : 1.9} />{label}
                </button>
              )
            })}
          </div>
        </nav>
      </div>

      {sheet && <NowPlaying pane={sheet} setPane={(p) => setSheet(p)} onClose={() => setSheet(null)} wide={wide} />}
      {settings && <SettingsDialog onClose={() => setSettings(false)} />}
      <Welcome />
      <SongMenuHost />
    </div>
  )
}

function SearchHint() {
  return (
    <div className="pg-tab mt-10 flex flex-col items-center gap-3 text-center text-white/55">
      <SearchIcon size={40} className="text-white/25" />
      <p className="max-w-[260px] text-[14px] leading-snug">Search songs, artists, albums and playlists on YouTube Music.</p>
    </div>
  )
}

/**
 * Press and hold a song = its menu (the desktop's right-click). Android usually reports a long press as a "contextmenu" event
 * by itself; this makes sure it always does, and that lifting the finger afterwards doesn't also play the song.
 */
function useLongPress() {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let start: { x: number; y: number } | null = null
    let nativeAt = 0
    let swallow = false                                            // the finger lifting after a long press is not a tap
    const cancel = () => { clearTimeout(timer); start = null }
    const down = (e: TouchEvent) => {
      swallow = false
      if (e.touches.length !== 1) return cancel()
      const t = e.touches[0], target = e.target as Element
      start = { x: t.clientX, y: t.clientY }
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (!start || Date.now() - nativeAt < 800) return          // Android already sent one
        swallow = true
        haptic('long')
        target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: start.x, clientY: start.y }))
        start = null
      }, 500)
    }
    const move = (e: TouchEvent) => { const t = e.touches[0]; if (start && t && Math.hypot(t.clientX - start.x, t.clientY - start.y) > 10) cancel() }
    const native = (e: Event) => { if (e.isTrusted) { nativeAt = Date.now(); swallow = true } }
    const mouse = (e: MouseEvent) => {
      if (!swallow || !e.isTrusted) return
      e.preventDefault(); e.stopPropagation()
      if (e.type === 'click') swallow = false
    }
    document.addEventListener('touchstart', down, { passive: true })
    document.addEventListener('touchmove', move, { passive: true })
    document.addEventListener('touchend', cancel)
    document.addEventListener('touchcancel', cancel)
    document.addEventListener('contextmenu', native, true)
    for (const t of ['mousedown', 'mouseup', 'click'] as const) window.addEventListener(t, mouse, true)
    return () => {
      cancel()
      document.removeEventListener('touchstart', down); document.removeEventListener('touchmove', move)
      document.removeEventListener('touchend', cancel); document.removeEventListener('touchcancel', cancel)
      document.removeEventListener('contextmenu', native, true)
      for (const t of ['mousedown', 'mouseup', 'click'] as const) window.removeEventListener(t, mouse, true)
    }
  }, [])
}

/** A drag on an element: follows the finger, and reports how far / how fast it went when let go. */
function useDrag(onEnd: (dx: number, dy: number, vx: number, vy: number) => void, onMove?: (dx: number, dy: number) => void) {
  const s = useRef<{ x: number; y: number; t: number } | null>(null)
  return {
    onTouchStart: (e: RTouchEvent) => { const t = e.touches[0]; s.current = { x: t.clientX, y: t.clientY, t: Date.now() } },
    onTouchMove: (e: RTouchEvent) => { const t = e.touches[0]; if (s.current) onMove?.(t.clientX - s.current.x, t.clientY - s.current.y) },
    onTouchEnd: (e: RTouchEvent) => {
      const st = s.current; s.current = null
      if (!st) return
      const t = e.changedTouches[0], dt = Math.max(1, Date.now() - st.t)
      onEnd(t.clientX - st.x, t.clientY - st.y, (t.clientX - st.x) / dt, (t.clientY - st.y) / dt)
    }
  }
}

/* ---------------------------------------------------------------- artwork ---------------------------------------------------------------- */
/**
 * Cover art that never blinks: the next picture is downloaded first and only then shown, cross-fading over the old one
 * (sliding in from the side of the skip when the song changed).
 */
function Art({ src, videoId, px, radius, className = '' }: { src: string | null; videoId: string | null; px: number; radius: number; className?: string }) {
  const [layers, setLayers] = useState<{ url: string; vid: string | null; anim: string; id: number }[]>([])
  const n = useRef(0)
  useEffect(() => {
    if (!src) return
    let live = true
    const show = (url: string) => setLayers((l) => {
      const last = l[l.length - 1]
      if (last?.url === url) return l
      const changed = !!last && last.vid !== videoId
      const { dir } = useSkip.getState()
      const anim = !last ? 'art-fade' : changed ? (dir === 'prev' ? 'slide-prev' : 'slide-next') : 'art-fade'
      return [...l.slice(-1), { url, vid: videoId, anim, id: ++n.current }]
    })
    const load = (url: string, fallback?: string) => {
      const img = new Image()
      img.referrerPolicy = 'no-referrer'
      img.onload = () => { if (live) show(url) }
      img.onerror = () => { if (live && fallback) load(fallback) }
      img.src = url
    }
    const big = fixUrl(hiRes(src, px)), plain = fixUrl(src)
    load(big, big !== plain ? plain : undefined)
    return () => { live = false }
  }, [src, videoId, px])
  return (
    <div className={`relative overflow-hidden bg-white/[.06] ${className}`} style={{ borderRadius: radius }}>
      {layers.map((l, i) => (
        <img key={l.id} src={l.url} alt="" draggable={false} referrerPolicy="no-referrer"
          className={`absolute inset-0 size-full object-cover ${i === layers.length - 1 ? l.anim : ''}`} />
      ))}
    </div>
  )
}

/* ---------------------------------------------------------------- mini player ---------------------------------------------------------------- */
function MiniPlayer({ onOpen }: { onOpen: (pane: Pane) => void }) {
  const s = usePlayer()
  const pending = useSkipPending()
  const [dx, setDx] = useState(0)
  const drag = useDrag((x, y, vx) => {
    setDx(0)
    if (Math.abs(x) > 70 || Math.abs(vx) > 0.6) cmd({ type: x < 0 ? 'next' : 'previous' })     // swipe sideways: next / previous
    else if (y < -40) onOpen('song')                                                          // swipe up: Now Playing
  }, (x, y) => { if (Math.abs(x) > Math.abs(y)) setDx(Math.max(-80, Math.min(80, x))) })
  if (!s.videoId && !s.title) return null
  const stop = (f: () => void) => (e: { stopPropagation(): void }) => { e.stopPropagation(); f() }
  return (
    <div className="mini-in px-3 pb-1.5 safe-x">
      <div role="button" tabIndex={0} onClick={() => onOpen('song')} aria-label="Open Now Playing" {...drag}
        style={{ transform: dx ? `translateX(${dx}px)` : undefined, transition: dx ? 'none' : undefined }}
        className="mini apple-mini relative flex h-[60px] items-center gap-3 rounded-[18px] pl-2 pr-1.5">
        <Art src={s.artwork} videoId={s.videoId} px={180} radius={9} className={`size-[44px] shrink-0 transition-opacity duration-300 ${pending ? 'opacity-50' : ''}`} />
        <span key={s.videoId ?? 'none'} className={`fade-swap min-w-0 flex-1 transition-opacity duration-300 ${pending ? 'opacity-50' : ''}`}>
          <span className="block truncate text-[15px] font-semibold leading-tight">{cleanTitle(s.title, s.artist) || 'Not playing'}</span>
          <span className="block truncate text-[13px] leading-tight text-white/55">{s.adActive ? 'Skipping an ad…' : s.artist}</span>
        </span>
        <button onClick={stop(() => cmd({ type: 'togglePlay' }))} aria-label={s.paused ? 'Play' : 'Pause'} className="tap grid size-11 shrink-0 place-items-center text-white">
          <span key={String(s.paused)} className="icon-swap">{s.paused ? <Play size={24} fill="currentColor" strokeWidth={0} /> : <Pause size={24} fill="currentColor" strokeWidth={0} />}</span>
        </button>
        <button onClick={stop(() => cmd({ type: 'next' }))} aria-label="Next" className="tap grid size-11 shrink-0 place-items-center text-white"><SkipForward size={26} fill="currentColor" strokeWidth={0} /></button>
        <MiniProgress />
      </div>
    </div>
  )
}

/** a hairline along the bottom of the mini player showing how far into the song you are */
function MiniProgress() {
  const live = useLiveTime()
  const duration = usePlayer((s) => s.duration)
  const pct = duration ? Math.min(100, (live / duration) * 100) : 0
  return (
    <span aria-hidden className="mini-progress pointer-events-none absolute inset-x-[18px] bottom-[3px] h-[2px] overflow-hidden rounded-full">
      <span className="block h-full rounded-full bg-white/70" style={{ width: `${pct}%` }} />
    </span>
  )
}

/* ---------------------------------------------------------------- Now Playing ---------------------------------------------------------------- */
function NowPlaying({ pane, setPane, onClose, wide }: { pane: Pane; setPane: (p: Pane) => void; onClose: () => void; wide: boolean }) {
  const s = usePlayer()
  const pending = useSkipPending()
  const [dy, setDy] = useState(0)
  const [closing, setClosing] = useState(false)
  const close = () => { if (closing) return; setClosing(true); setTimeout(onClose, 280) }
  // pull down to close (on the artwork / top bar; in the lyrics and queue lists only from the top bar, so they still scroll)
  const drag = useDrag((_x, y, _vx, vy) => { if (y > 130 || vy > 0.7) close(); else setDy(0) }, (x, y) => { if (y > 0 && Math.abs(y) > Math.abs(x)) setDy(y) })
  // on the artwork: pull down to close, or swipe sideways for the next / previous song
  const [artDx, setArtDx] = useState(0)
  const axis = useRef<'x' | 'y' | null>(null)
  // double-tap the cover to like (Instagram / TIDAL style): a heart bursts out; it never un-likes
  const [burst, setBurst] = useState(0)
  const lastTap = useRef(0)
  const artTap = () => {
    const now = Date.now()
    if (now - lastTap.current < 320) {
      lastTap.current = 0
      setBurst((b) => b + 1)
      if (usePlayer.getState().likeStatus !== 'LIKE') cmd({ type: 'like' }); else haptic('confirm')
    } else lastTap.current = now
  }
  const artDrag = useDrag((x, y, vx, vy) => {
    const a = axis.current; axis.current = null
    setArtDx(0)
    if (a === 'x') { if (Math.abs(x) > 80 || Math.abs(vx) > 0.6) cmd({ type: x < 0 ? 'next' : 'previous' }); return }
    if (y > 130 || vy > 0.7) close(); else setDy(0)
  }, (x, y) => {
    if (!axis.current && Math.hypot(x, y) > 12) axis.current = Math.abs(x) > Math.abs(y) ? 'x' : 'y'
    if (axis.current === 'x') setArtDx(Math.max(-140, Math.min(140, x * 0.8)))
    else if (axis.current === 'y' && y > 0) setDy(y)
  })
  const more = (e: RMouseEvent) => s.videoId && openSongMenu({ videoId: s.videoId, title: s.title, artist: s.artist, album: s.album, albumId: s.albumId, thumbnail: s.artwork ?? undefined }, e)
  const current: Pane = wide && pane === 'song' ? 'lyrics' : pane
  const toggle = (p: Pane) => setPane(current === p ? (wide ? 'lyrics' : 'song') : p)
  const liked = s.likeStatus === 'LIKE'

  const titleRow = (
    <div className="flex items-center gap-3">
      <div key={s.videoId ?? 'none'} className={`fade-swap min-w-0 flex-1 transition-opacity duration-300 ${pending ? 'opacity-45' : ''}`}>
        <div className="truncate text-[21px] font-bold leading-tight tracking-tight">{cleanTitle(s.title, s.artist) || 'Not playing'}</div>
        {s.adActive ? <div className="truncate text-[19px] leading-tight text-white/50">Skipping an ad…</div>
          : <button onClick={() => { if (s.artist) { openArtist({ name: s.artist }); close() } }} className="block max-w-full truncate text-left text-[19px] leading-tight text-white/55">{s.artist}</button>}
      </div>
      <button onClick={() => cmd({ type: 'like' })} aria-label="Like" aria-pressed={liked} className="circle-btn tap grid size-9 shrink-0 place-items-center rounded-full">
        <Heart key={String(liked)} size={18} fill={liked ? 'currentColor' : 'none'} strokeWidth={2.2} className={liked ? 'heart-pop text-white' : 'text-white/80'} />
      </button>
      <button onClick={more} aria-label="More options" className="circle-btn tap grid size-9 shrink-0 place-items-center rounded-full text-white/80"><Ellipsis size={19} strokeWidth={2.4} /></button>
    </div>
  )

  return (
    <div role="dialog" aria-label="Now playing"
      className={`np fixed inset-0 z-[150] flex flex-col overflow-hidden bg-black ${closing ? 'np-out' : 'np-in'}`}
      style={{ transform: dy ? `translateY(${dy}px)` : undefined, transition: dy && !closing ? 'none' : undefined, borderRadius: dy ? 34 : undefined, ['--np-y' as string]: `${dy}px` }}>
      <ArtWash src={s.artwork} />

      <div className="safe-top relative z-10 flex shrink-0 justify-center pb-2" {...drag}>
        <button onClick={close} aria-label="Close Now Playing" className="grid h-6 w-24 place-items-center"><span className="block h-[5px] w-10 rounded-full bg-white/35" /></button>
      </div>

      <div className={`safe-x relative z-10 flex min-h-0 flex-1 ${wide ? 'flex-row gap-10 px-10' : 'flex-col px-7'}`}>
        {(wide || current === 'song') && (
          <div className={`flex min-h-0 items-center justify-center ${wide ? 'w-[44%] shrink-0 py-6' : 'flex-1 py-4'}`} {...artDrag}>
            <div onClick={artTap} className={`art-stage relative aspect-square max-h-full w-full max-w-[470px] ${s.paused ? 'art-paused' : ''} ${pending ? 'art-pending' : ''}`}
              style={artDx ? { translate: `${artDx}px 0`, rotate: `${artDx / 40}deg`, transition: 'none' } : undefined}>
              <Art src={s.artwork} videoId={s.videoId} px={1080} radius={14} className="size-full" />
              {burst > 0 && <span key={burst} aria-hidden className="pointer-events-none absolute inset-0 grid place-items-center">
                <Heart size={110} fill="white" strokeWidth={0} className="heart-burst text-white" /></span>}
            </div>
          </div>
        )}

        <div className={`flex min-h-0 flex-col ${wide ? 'flex-1 py-4' : current === 'song' ? 'shrink-0' : 'flex-1'}`}>
          {current !== 'song' && (
            <>
              {!wide && <div className="flex shrink-0 items-center gap-3 pb-1 pt-1">
                <Art src={s.artwork} videoId={s.videoId} px={180} radius={8} className="size-14 shrink-0" />
                <div className="min-w-0 flex-1">{titleRow}</div>
              </div>}
              <div key={current} className="pane-in pane-fade relative min-h-0 flex-1">
                {current === 'lyrics'
                  ? <ErrorBoundary label="Couldn’t show lyrics."><div className="np-lyrics h-full"><LyricsPanel embedded /></div></ErrorBoundary>
                  : <QueueList onPlayed={() => setPane(wide ? 'lyrics' : 'song')} />}
              </div>
            </>
          )}

          <div className="np-bottom shrink-0">
            {(current === 'song' || wide) && <div className="pb-1 pt-2">{titleRow}</div>}
            <Scrub />
            <div className="flex items-center justify-center gap-[13%] py-1">
              <button aria-label="Previous" onClick={() => cmd({ type: 'previous' })} className="tap grid size-16 place-items-center text-white"><SkipBack size={38} fill="currentColor" strokeWidth={0} /></button>
              <button aria-label={s.paused ? 'Play' : 'Pause'} onClick={() => cmd({ type: 'togglePlay' })} className="tap grid size-20 place-items-center text-white">
                <span key={String(s.paused)} className="icon-swap">{s.paused ? <Play size={52} fill="currentColor" strokeWidth={0} /> : <Pause size={52} fill="currentColor" strokeWidth={0} />}</span>
              </button>
              <button aria-label="Next" onClick={() => cmd({ type: 'next' })} className="tap grid size-16 place-items-center text-white"><SkipForward size={38} fill="currentColor" strokeWidth={0} /></button>
            </div>
            <div className="flex items-center justify-between px-1 pt-3">
              <ToolButton on={current === 'lyrics'} label="Lyrics" onClick={() => toggle('lyrics')}><MessageSquareQuote size={21} /></ToolButton>
              <ToolButton on={s.shuffle} label="Shuffle" onClick={() => cmd({ type: 'shuffle' })}><Shuffle size={20} /></ToolButton>
              <span className="tool grid size-10 place-items-center rounded-[11px] text-white/70"><PlaybackMenu /></span>
              <ToolButton on={s.repeat !== 'NONE'} label="Repeat" onClick={() => cmd({ type: 'repeat' })}>{s.repeat === 'ONE' ? <Repeat1 size={20} /> : <Repeat size={20} />}</ToolButton>
              <ToolButton on={current === 'queue'} label="Up next" onClick={() => toggle('queue')}><ListMusic size={22} /></ToolButton>
            </div>
            {s.album && current === 'song' && !wide && (
              <button onClick={() => { openAlbum({ title: s.album, artist: s.artist, browseId: s.albumId || undefined }); close() }}
                className="tap mx-auto mt-3 flex max-w-[70%] items-center gap-1.5 text-[12.5px] font-medium text-white/45"><Disc3 size={14} className="shrink-0" /><span className="truncate">{s.album}</span></button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

/** Apple-style toggle: a plain glyph, or a light rounded square with a dark glyph when it's on */
function ToolButton({ on, label, onClick, children }: { on: boolean; label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button aria-label={label} aria-pressed={on} onClick={onClick}
      className={`tool tap grid size-10 place-items-center rounded-[11px] transition-colors duration-200 ${on ? 'bg-white/90 text-black' : 'text-white/70'}`}>{children}</button>
  )
}

/** Progress: a thin line that thickens under your finger; elapsed time on the left, time left on the right */
function Scrub() {
  const live = useLiveTime()
  const duration = usePlayer((s) => s.duration)
  const [drag, setDrag] = useState<number | null>(null)
  const bar = useRef<HTMLDivElement>(null)
  const at = (x: number) => { const r = bar.current?.getBoundingClientRect(); return !r || !duration ? 0 : Math.max(0, Math.min(1, (x - r.left) / r.width)) * duration }
  const v = Math.min(drag ?? live, duration || 0)
  const pct = duration ? (v / duration) * 100 : 0
  return (
    <div className="pb-1 pt-3">
      <div ref={bar} className={`scrub ${drag !== null ? 'scrub-active' : ''}`} role="slider" aria-label="Seek" aria-valuemin={0} aria-valuemax={Math.round(duration)} aria-valuenow={Math.round(v)}
        onPointerDown={(e) => { if (!duration) return; e.currentTarget.setPointerCapture(e.pointerId); haptic('tick'); setDrag(at(e.clientX)) }}
        onPointerMove={(e) => { if (drag !== null) setDrag(at(e.clientX)) }}
        onPointerUp={() => { if (drag !== null) { seekTo(drag); setDrag(null) } }}
        onPointerCancel={() => setDrag(null)}>
        <div className="scrub-track"><div className="scrub-fill" style={{ width: `${pct}%` }} /></div>
      </div>
      <div className="mt-1.5 flex justify-between text-[11.5px] font-medium tabular-nums text-white/45">
        <span>{fmt(v)}</span><span>-{fmt(Math.max(0, (duration || 0) - v))}</span>
      </div>
    </div>
  )
}

/** The current artwork as a soft, blurred background. Each artwork is drawn small once (cheap) and the new one cross-fades in. */
function WashLayer({ img, on }: { img: HTMLImageElement; on: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current, ctx = c?.getContext('2d')
    if (!c || !ctx) return
    ctx.filter = 'blur(4px) saturate(1.6)'
    try { ctx.drawImage(img, -8, -8, c.width + 16, c.height + 16) } catch { /* ignore */ }
  }, [img])
  return <canvas ref={ref} width={40} height={40} className="wash absolute -inset-[20%] size-[140%]" data-on={on ? 1 : 0} />
}
/** the cover's main colour, made rich enough to tint the screen (null if the picture can't be read) */
function tintOf(img: HTMLImageElement): string | null {
  try {
    const c = document.createElement('canvas'); c.width = 12; c.height = 12
    const ctx = c.getContext('2d', { willReadFrequently: true }); if (!ctx) return null
    ctx.drawImage(img, 0, 0, 12, 12)
    const d = ctx.getImageData(0, 0, 12, 12).data
    // weight colourful pixels more than grey ones, so a small bright accent wins over a big dull background
    let r = 0, g = 0, b = 0, w = 0
    for (let i = 0; i < d.length; i += 4) {
      const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2])
      const wt = 0.15 + (mx - mn) / 255 + (mx > 40 ? 0.1 : 0)
      r += d[i] * wt; g += d[i + 1] * wt; b += d[i + 2] * wt; w += wt
    }
    r /= w; g /= w; b /= w
    const mx = Math.max(r, g, b) / 255, mn = Math.min(r, g, b) / 255, l = (mx + mn) / 2
    let h = 0; const dd = mx - mn
    const s = dd === 0 ? 0 : dd / (1 - Math.abs(2 * l - 1))
    if (dd) { const R = r / 255, G = g / 255, B = b / 255; h = mx === R ? ((G - B) / dd) % 6 : mx === G ? (B - R) / dd + 2 : (R - G) / dd + 4; h *= 60; if (h < 0) h += 360 }
    return `hsl(${Math.round(h)} ${Math.round(Math.min(85, Math.max(s * 100, 18)))}% ${Math.round(Math.min(46, Math.max(l * 100, 30)))}%)`
  } catch { return null }
}
function ArtWash({ src }: { src: string | null }) {
  const [layers, setLayers] = useState<{ id: number; img: HTMLImageElement; on: boolean }[]>([])
  const [tint, setTint] = useState<string | null>(null)
  const n = useRef(0)
  useEffect(() => {
    if (!src) return
    let live = true
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.referrerPolicy = 'no-referrer'
    img.onload = () => {
      if (!live) return
      const id = ++n.current
      setTint(tintOf(img))
      setLayers((l) => [...l.slice(-2), { id, img, on: false }])
      requestAnimationFrame(() => requestAnimationFrame(() => live && setLayers((l) => l.map((x) => ({ ...x, on: x.id === id })))))
      setTimeout(() => setLayers((l) => l.filter((x) => x.on || x.id > id)), 1200)
    }
    img.src = src
    return () => { live = false }
  }, [src])
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0">
      {layers.map((l) => <WashLayer key={l.id} img={l.img} on={l.on} />)}
      {/* the cover's colour tints the whole screen, Apple Music style; it glides to the next song's colour */}
      <div className="np-tint absolute inset-0" style={{ ['--tint' as string]: tint ?? 'transparent' }} />
      <div className="absolute inset-0 bg-gradient-to-b from-black/20 via-black/45 to-black/85" />
    </div>
  )
}

/** "Up next": your own queue first (reorderable from the song menu, removable here), then what YouTube Music plays after. */
function QueueList({ onPlayed }: { onPlayed: () => void }) {
  const { userQueue, natural, shuffle } = useUpcoming()
  const playlistId = usePlayer((s) => s.playlistId)
  const play = (it: QueueItem, fromYtm: boolean) => {
    if (!fromYtm) cmd({ type: 'queueRemove', index: userQueue.findIndex((x) => x.videoId === it.videoId) })
    cmd({ type: 'playTrack', videoId: it.videoId, playlistId: fromYtm ? playlistId ?? undefined : undefined })
    onPlayed()
  }
  const row = (it: QueueItem, mine: boolean, i: number) => (
    <div key={`${mine ? 'q' : 'n'}${it.videoId}${i}`} className="q-row flex items-center gap-3 rounded-2xl py-1.5 pl-1 pr-1" style={{ animationDelay: `${Math.min(i, 12) * 28}ms` }}>
      <button onClick={() => play(it, !mine)} className="tap flex min-w-0 flex-1 items-center gap-3 text-left">
        <span className="size-12 shrink-0 overflow-hidden rounded-xl bg-hover"><Thumb src={it.thumbnail} hires={160} /></span>
        <span className="min-w-0">
          <span className="block truncate text-[15px] font-semibold">{cleanTitle(it.title, it.artist)}</span>
          <span className="block truncate text-[13px] text-white/55">{it.artist}</span>
        </span>
      </button>
      {mine && <button aria-label="Remove from queue" onClick={() => cmd({ type: 'queueRemove', index: i })}
        className="tap grid size-10 shrink-0 place-items-center rounded-full text-white/50"><X size={18} /></button>}
    </div>
  )
  const section = (label: string, extra?: ReactNode) => (
    <div className="flex items-center justify-between px-1 pb-1 pt-4"><p className="text-[12px] font-bold uppercase tracking-wider text-white/45">{label}</p>{extra}</div>
  )
  return (
    <div className="scroll-area h-full overflow-y-auto pb-4">
      {userQueue.length > 0 && (<>
        {section('Playing next', <button onClick={() => cmd({ type: 'queueClear' })} className="tap rounded-full bg-white/10 px-3 py-1 text-[12px] font-semibold text-white/70">Clear</button>)}
        {userQueue.map((it, i) => row(it, true, i))}
      </>)}
      {section(shuffle ? 'Shuffle is on' : 'Up next')}
      {shuffle && <p className="px-1 text-[13.5px] text-white/55">The next song is picked at random from this playlist.</p>}
      {!shuffle && natural.slice(0, 30).map((it, i) => row(it, false, i))}
      {!shuffle && !natural.length && <p className="px-1 py-2 text-[13.5px] text-white/55">Nothing queued up. Hold a song anywhere and choose “Play next” or “Add to queue”.</p>}
    </div>
  )
}

/* ---------------------------------------------------------------- account ---------------------------------------------------------------- */
function MobileAccount({ onSettings }: { onSettings: () => void }) {
  const loggedIn = usePlayer((s) => s.loggedIn)
  const { data } = useRpc('account', undefined, loggedIn)
  const [menu, setMenu] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!menu) return
    const off = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setMenu(false) }
    window.addEventListener('mousedown', off)
    return () => window.removeEventListener('mousedown', off)
  }, [menu])

  if (loggedIn) {
    const name = data?.name?.trim() ?? ''
    return (
      <div ref={box} className="relative">
        <button onClick={() => setMenu((m) => !m)} aria-label="Account" aria-expanded={menu}
          className="lens tap grid size-10 place-items-center rounded-full text-[16px] font-bold">{(name[0] ?? '♪').toUpperCase()}</button>
        {menu && (
          <div role="menu" className="menu-pop pop-in absolute right-0 top-[48px] z-50 w-56 origin-top-right rounded-2xl p-1.5">
            {name && <div className="truncate px-3 pb-1.5 pt-1 text-[12.5px] text-mute">Signed in as {name}</div>}
            <button role="menuitem" onClick={() => { setMenu(false); onSettings() }} className="w-full rounded-xl px-3 py-3 text-left text-[15px] hover:bg-white/10">Settings</button>
            <button role="menuitem" onClick={() => { setMenu(false); void window.ytm.signOut() }} className="w-full rounded-xl px-3 py-3 text-left text-[15px] hover:bg-white/10">Sign out</button>
          </div>
        )}
      </div>
    )
  }

  return (<>
    <button onClick={onSettings} aria-label="Settings" className="tap grid size-10 place-items-center rounded-full text-white/60"><Gear size={20} /></button>
    <button onClick={openWelcome} className="lens tap h-10 rounded-full px-4 text-[14px] font-semibold">Sign in</button>
  </>)
}
