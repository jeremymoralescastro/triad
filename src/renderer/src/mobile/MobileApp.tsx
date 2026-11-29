import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as RMouseEvent, type ReactNode, type TouchEvent as RTouchEvent } from 'react'
import { ArrowLeft, ChevronDown, Disc3, Ellipsis, Heart, House, Library, ListMusic, Pause, Play, Repeat, Repeat1, Search as SearchIcon, Settings as Gear, Shuffle, SkipBack, SkipForward, X } from 'lucide-react'
import type { Item, LoginStatus, QueueItem } from '@shared/types'
import { usePlayer } from '@/lib/store'
import { useRpc } from '@/lib/useRpc'
import { openAlbum, openArtist, openSongMenu, openTarget, toast, type View } from '@/lib/view'
import { cleanTitle } from '@/lib/title'
import { Wallpaper } from '@/components/Wallpaper'
import { Thumb } from '@/components/Thumb'
import { hiRes } from '@/lib/art'
import { SearchBox } from '@/components/SearchBox'
import { PartyButton } from '@/components/PartyButton'
import { HomeStats } from '@/components/HomeStats'
import { LibraryPanel } from '@/components/LibraryPanel'
import { LyricsPanel } from '@/components/LyricsPanel'
import { useUpcoming } from '@/components/QueueBar'
import { PlaybackMenu } from '@/components/PlaybackMenu'
import { ScrubBar, useLiveTime } from '@/components/ScrubBar'
import { SettingsDialog } from '@/components/SettingsDialog'
import { SongMenuHost } from '@/components/SongMenu'
import { ShelfView } from '@/views/ShelfView'
import { ArtistView } from '@/views/ArtistView'
import { PlaylistView } from '@/views/PlaylistView'
import { ErrorBoundary } from './ErrorBoundary'

type Tab = 'home' | 'search' | 'library'
type Pane = 'song' | 'lyrics' | 'queue'
const cmd = (c: Parameters<typeof window.ytm.command>[0]) => window.ytm.command(c)
const greeting = () => {
  const h = new Date().getHours()
  return h < 5 ? 'Still up?' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
}

/** which way the last skip went, so the new song's artwork slides in from the right side (next) or the left (previous) */
let skipDir: 'next' | 'prev' | '' = ''
let skipAt = 0
window.ytm.onCommand?.((c) => {
  if (c.type === 'next' || c.type === 'playTrack') { skipDir = 'next'; skipAt = Date.now() }
  else if (c.type === 'previous') { skipDir = 'prev'; skipAt = Date.now() }
})
const slideClass = (base: string) => (Date.now() - skipAt < 4000 ? (skipDir === 'prev' ? 'slide-prev' : 'slide-next') : base)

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

  const top = stack[stack.length - 1]
  const push = (v: View) => { motion.current = 'push'; setStack((s) => [...s, v]); setSheet(null) }
  const pop = () => { motion.current = 'pop'; setStack((s) => s.slice(0, -1)) }
  const open = (it: Item) => { const v = openTarget(it); if (v) push(v) }
  const goTab = (t: Tab) => {
    if (t === tab && !stack.length) { scroller.current?.scrollTo({ top: 0, behavior: 'smooth' }); return }
    motion.current = 'tab'; setStack([]); setTab(t)
  }
  useLayoutEffect(() => { scroller.current?.scrollTo({ top: 0 }) }, [top, tab])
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
      if (document.querySelector(POPUP)) { document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); return true }
      if (backHandlers.length) { backHandlers[backHandlers.length - 1](); return true }
      if (s.stack.length) { motion.current = 'pop'; setStack((st) => st.slice(0, -1)); return true }
      if (s.tab !== 'home') { motion.current = 'tab'; setTab('home'); return true }
      return false
    }
    return () => { window.__triadBack = undefined }
  }, [])

  useLongPress()

  const title = tab === 'home' ? greeting() : tab === 'search' ? 'Search' : 'Library'
  const pageKey = top ? `${stack.length}:${top.name}:${top.name === 'artist' ? top.browseId ?? top.artistName : top.browseId}` : `tab:${tab}`
  const tabs = (wide ? [['home', 'Home', House], ['search', 'Search', SearchIcon]] : [['home', 'Home', House], ['search', 'Search', SearchIcon], ['library', 'Library', Library]]) as [Tab, string, typeof House][]
  const tabIndex = Math.max(0, tabs.findIndex(([k]) => k === tab))

  // keep "what plays next" loaded (and its artwork downloaded), so pressing Next shows the next song instantly
  const { next } = useUpcoming()
  useEffect(() => { if (next?.thumbnail) for (const px of [160, 1080]) { const i = new Image(); i.referrerPolicy = 'no-referrer'; i.src = hiRes(next.thumbnail, px) } }, [next?.thumbnail])
  useEffect(() => {                                              // and its lyrics, so they're there the moment it starts
    if (!next?.title) return
    const t = setTimeout(() => { window.ytm.lyrics({ title: next.title, artist: next.artist }).catch(() => {}) }, 2500)
    return () => clearTimeout(t)
  }, [next?.videoId])

  return (
    <div className="relative flex h-full flex-col">
      <Wallpaper />

      <div className="relative flex min-h-0 flex-1 safe-x">
        {wide && (
          <aside className="safe-top relative z-10 flex w-[320px] shrink-0 flex-col pb-2 pl-2">
            <ErrorBoundary><LibraryPanel view={top ?? { name: 'home' }} go={(v) => { setStack([v]); motion.current = 'push' }} wide /></ErrorBoundary>
          </aside>
        )}

        <div className="relative flex min-w-0 flex-1 flex-col">
          <header className="safe-top relative z-20 flex shrink-0 items-center gap-2 px-4 pb-2">
            {top ? (
              <button onClick={pop} aria-label="Back" className="glass tap grid size-10 shrink-0 place-items-center rounded-full text-white/90"><ArrowLeft size={20} /></button>
            ) : <h1 key={title} className="title-in truncate text-[27px] font-extrabold tracking-tight">{title}</h1>}
            <div className="ml-auto flex shrink-0 items-center gap-2">
              <PartyButton />
              <MobileAccount onSettings={() => setSettings(true)} />
            </div>
          </header>

          <main className="relative min-h-0 flex-1">
            {!top && tab === 'library' ? (
              <div key={pageKey} className="pg-tab h-full px-2 pb-2"><ErrorBoundary><LibraryPanel view={{ name: 'home' }} go={push} wide /></ErrorBoundary></div>
            ) : (
              <div ref={scroller} className="scroll-area relative h-full overflow-y-auto overflow-x-hidden">
                <div key={pageKey} className={`relative px-4 pb-8 pt-1 ${motion.current === 'push' ? 'pg-push' : motion.current === 'pop' ? 'pg-pop' : 'pg-tab'}`}>
                  {top && (top.name === 'playlist' || top.name === 'artist') &&
                    <div aria-hidden className="pointer-events-none absolute inset-x-0 -top-1 h-[380px] bg-gradient-to-b from-brand/45 via-brand/15 to-transparent" />}
                  <div className="relative">
                    <ErrorBoundary key={pageKey}>
                      {top?.name === 'artist' && <ArtistView browseId={top.browseId} name={top.artistName} onOpen={open} />}
                      {top?.name === 'playlist' && <PlaylistView view={top} onOpen={open} />}
                      {!top && tab === 'home' && (<><HomeStats /><ShelfView method="home" args={undefined} onOpen={open} /></>)}
                      {!top && tab === 'search' && (<>
                        <div className="relative z-20 mb-5"><SearchBox query={query} setQuery={setQuery} onSubmit={(q) => setSubmitted(q)} /></div>
                        {submitted
                          ? <ShelfView key={submitted} method="search" args={{ query: submitted }} onOpen={open} empty={`No results for “${submitted}”.`} />
                          : <SearchHint />}
                      </>)}
                    </ErrorBoundary>
                  </div>
                </div>
              </div>
            )}
          </main>
        </div>
      </div>

      <MiniPlayer onOpen={(p) => setSheet(p)} />
      <nav className="safe-bottom relative z-10 shrink-0 px-6" aria-label="Sections">
        <div className="relative grid h-14" style={{ gridTemplateColumns: `repeat(${tabs.length}, 1fr)` }}>
          <span aria-hidden className="nav-pill absolute top-1.5 h-11 rounded-2xl" style={{ width: `${100 / tabs.length}%`, transform: `translateX(${tabIndex * 100}%)`, opacity: top ? 0.35 : 1 }} />
          {tabs.map(([k, label, Icon]) => {
            const on = tab === k
            return (
              <button key={k} onClick={() => goTab(k)} aria-current={on && !top ? 'page' : undefined}
                className={`relative flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors duration-300 ${on ? 'text-white' : 'text-white/50'}`}>
                <Icon size={22} className={`transition-transform duration-300 ${on ? 'scale-110 text-accent' : ''}`} />{label}
              </button>
            )
          })}
        </div>
      </nav>

      {sheet && <NowPlaying pane={sheet} setPane={(p) => setSheet(p)} onClose={() => setSheet(null)} wide={wide} />}
      {settings && <SettingsDialog onClose={() => setSettings(false)} />}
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
        try { navigator.vibrate?.(12) } catch { /* ignore */ }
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

/* ---------------------------------------------------------------- mini player ---------------------------------------------------------------- */
function MiniPlayer({ onOpen }: { onOpen: (pane: Pane) => void }) {
  const s = usePlayer()
  const live = useLiveTime()
  const [dx, setDx] = useState(0)
  const [nudge, setNudge] = useState<'' | 'next' | 'prev'>('')
  const drag = useDrag((x, y, vx) => {
    setDx(0)
    if (Math.abs(x) > 70 || Math.abs(vx) > 0.6) {            // swipe sideways: next / previous song
      const next = x < 0
      setNudge(next ? 'next' : 'prev'); setTimeout(() => setNudge(''), 320)
      cmd({ type: next ? 'next' : 'previous' })
    } else if (y < -40) onOpen('song')                        // swipe up: open Now Playing
  }, (x, y) => { if (Math.abs(x) > Math.abs(y)) setDx(Math.max(-90, Math.min(90, x))) })
  if (!s.videoId && !s.title) return null
  const liked = s.likeStatus === 'LIKE'
  const pct = s.duration ? Math.min(100, (live / s.duration) * 100) : 0
  const stop = (f: () => void) => (e: { stopPropagation(): void }) => { e.stopPropagation(); f() }
  return (
    <div className="mini-in relative z-10 mb-1 shrink-0 px-2 safe-x">
      <div role="button" tabIndex={0} onClick={() => onOpen('song')} aria-label="Open Now Playing" {...drag}
        style={{ transform: dx ? `translateX(${dx}px)` : undefined, transition: dx ? 'none' : undefined }}
        className={`mini glass relative flex h-[66px] items-center gap-3 overflow-hidden rounded-[22px] pl-2 pr-1 ${nudge === 'next' ? 'nudge-left' : nudge === 'prev' ? 'nudge-right' : ''}`}>
        <span key={s.artwork ?? 'none'} className={`${slideClass('art-in')} size-[50px] shrink-0 overflow-hidden rounded-[14px] bg-hover shadow-[0_4px_14px_rgba(0,0,0,.45)]`}><Thumb src={s.artwork} hires={160} /></span>
        <span key={s.videoId ?? 'none'} className="now-in min-w-0 flex-1">
          <span className="block truncate text-[15px] font-semibold">{cleanTitle(s.title, s.artist) || 'Nothing playing'}</span>
          <span className="block truncate text-[12.5px] text-mute">{s.adActive ? 'Skipping an ad…' : s.artist}</span>
        </span>
        <button onClick={stop(() => cmd({ type: 'like' }))} aria-label="Like" aria-pressed={liked}
          className={`tap grid size-10 shrink-0 place-items-center rounded-full ${liked ? 'text-accent' : 'text-white/70'}`}>
          <Heart key={String(liked)} size={21} fill={liked ? 'currentColor' : 'none'} className={liked ? 'heart-pop' : ''} />
        </button>
        <button onClick={stop(() => cmd({ type: 'togglePlay' }))} aria-label={s.paused ? 'Play' : 'Pause'}
          className="tap grid size-11 shrink-0 place-items-center rounded-full text-white">
          <span key={String(s.paused)} className="icon-swap">{s.paused ? <Play size={25} fill="currentColor" /> : <Pause size={25} fill="currentColor" />}</span>
        </button>
        <button onClick={stop(() => cmd({ type: 'next' }))} aria-label="Next" className="tap grid size-10 shrink-0 place-items-center rounded-full text-white/90"><SkipForward size={21} fill="currentColor" /></button>
        <span aria-hidden className="absolute inset-x-4 bottom-[3px] h-[2.5px] overflow-hidden rounded-full bg-white/10">
          <span className="block h-full rounded-full bg-accent" style={{ width: `${pct}%` }} />
        </span>
      </div>
    </div>
  )
}

/* ---------------------------------------------------------------- Now Playing ---------------------------------------------------------------- */
function NowPlaying({ pane, setPane, onClose, wide }: { pane: Pane; setPane: (p: Pane) => void; onClose: () => void; wide: boolean }) {
  const s = usePlayer()
  const [dy, setDy] = useState(0)
  const [closing, setClosing] = useState(false)
  const close = () => { if (closing) return; setClosing(true); setTimeout(onClose, 260) }
  // pull down to close (anywhere on the top part; in the lyrics / queue lists only from the header, so scrolling still works)
  const drag = useDrag((_x, y, _vx, vy) => { if (y > 130 || vy > 0.7) close(); else setDy(0) }, (x, y) => { if (y > 0 && Math.abs(y) > Math.abs(x)) setDy(y) })
  const more = (e: RMouseEvent) => s.videoId && openSongMenu({ videoId: s.videoId, title: s.title, artist: s.artist, album: s.album, albumId: s.albumId, thumbnail: s.artwork ?? undefined }, e)
  const panes: [Pane, string][] = [['song', 'Song'], ['lyrics', 'Lyrics'], ['queue', 'Up next']]
  const shownPanes = wide ? panes.filter(([k]) => k !== 'song') : panes
  const current = wide && pane === 'song' ? 'lyrics' : pane
  const idx = Math.max(0, shownPanes.findIndex(([k]) => k === current))

  return (
    <div role="dialog" aria-label="Now playing"
      className={`np fixed inset-0 z-[150] flex flex-col overflow-hidden bg-black ${closing ? 'np-out' : 'np-in'}`}
      style={{ transform: dy ? `translateY(${dy}px)` : undefined, transition: dy && !closing ? 'none' : undefined, borderRadius: dy ? 28 : undefined, ['--np-y' as string]: `${dy}px` }}>
      <ArtWash src={s.artwork} />

      <div className="safe-top relative z-10 flex shrink-0 items-center gap-2 px-3 pb-1" {...drag}>
        <button onClick={close} aria-label="Close Now Playing" className="tap grid size-11 shrink-0 place-items-center rounded-full text-white/90"><ChevronDown size={28} /></button>
        <div role="tablist" aria-label="Now playing sections" className="relative mx-auto flex rounded-full bg-white/10 p-1">
          <span aria-hidden className="absolute bottom-1 top-1 rounded-full bg-white/20 transition-transform duration-300 ease-[cubic-bezier(.2,.8,.2,1)]"
            style={{ width: `calc((100% - 8px) / ${shownPanes.length})`, transform: `translateX(${idx * 100}%)` }} />
          {shownPanes.map(([k, label]) => (
            <button key={k} role="tab" aria-selected={current === k} onClick={() => setPane(k)}
              className={`relative z-10 h-8 w-[76px] rounded-full text-[13px] font-semibold transition-colors ${current === k ? 'text-white' : 'text-white/60'}`}>{label}</button>
          ))}
        </div>
        <button onClick={more} aria-label="More options" className="tap grid size-11 shrink-0 place-items-center rounded-full text-white/90"><Ellipsis size={23} /></button>
      </div>

      <div className={`safe-x relative z-10 flex min-h-0 flex-1 ${wide ? 'flex-row gap-8 px-8' : 'flex-col px-6'}`}>
        {/* artwork (phone: only on the Song tab; wide: always, on the left) */}
        {(wide || current === 'song') && (
          <div className={`flex min-h-0 items-center justify-center ${wide ? 'w-[44%] shrink-0 py-6' : 'flex-1 py-3'}`} {...(wide ? {} : drag)}>
            <div key={s.videoId ?? 'none'} className={`art-big ${slideClass('')} aspect-square max-h-full w-full max-w-[460px] overflow-hidden rounded-[30px] bg-hover ${s.paused ? 'art-paused' : ''}`}>
              <Thumb src={s.artwork} hires={1080} />
            </div>
          </div>
        )}

        <div className={`flex min-h-0 flex-col ${wide ? 'flex-1 py-3' : current === 'song' ? 'shrink-0' : 'flex-1'}`}>
          {current !== 'song' && (
            <div key={current} className="pane-in min-h-0 flex-1 pb-2">
              {current === 'lyrics'
                ? <ErrorBoundary label="Couldn’t show lyrics."><div className="np-lyrics h-full"><LyricsPanel embedded /></div></ErrorBoundary>
                : <QueueList onPlayed={() => setPane(wide ? 'lyrics' : 'song')} />}
            </div>
          )}

          <div className="shrink-0 pb-[calc(var(--sab,0px)+18px)]">
            <div className="flex items-center gap-3 pt-2">
              {current !== 'song' && !wide && <span className="size-12 shrink-0 overflow-hidden rounded-xl bg-hover"><Thumb src={s.artwork} hires={160} /></span>}
              <div key={s.videoId ?? 'none'} className="now-in min-w-0 flex-1">
                <div className="truncate text-[23px] font-extrabold leading-tight tracking-tight">{cleanTitle(s.title, s.artist) || 'Nothing playing'}</div>
                {s.adActive ? <div className="text-[15px] text-white/55">Skipping an ad…</div> : s.artist && <button onClick={() => { openArtist({ name: s.artist }); close() }} className="max-w-full truncate text-[16px] text-white/65">{s.artist}</button>}
              </div>
              <button onClick={() => cmd({ type: 'like' })} aria-label="Like" aria-pressed={s.likeStatus === 'LIKE'}
                className={`tap grid size-11 shrink-0 place-items-center rounded-full ${s.likeStatus === 'LIKE' ? 'text-accent' : 'text-white/70'}`}>
                <Heart key={s.likeStatus} size={25} fill={s.likeStatus === 'LIKE' ? 'currentColor' : 'none'} className={s.likeStatus === 'LIKE' ? 'heart-pop' : ''} />
              </button>
            </div>

            <div className="np-scrub pt-2"><ScrubBar /></div>

            <div className="flex items-center justify-between px-1 pt-1">
              <button aria-label="Shuffle" aria-pressed={s.shuffle} onClick={() => cmd({ type: 'shuffle' })}
                className={`tap relative grid size-11 place-items-center ${s.shuffle ? 'text-accent' : 'text-white/55'}`}><Shuffle size={21} />{s.shuffle && <i className="absolute bottom-0.5 size-1 rounded-full bg-accent" />}</button>
              <button aria-label="Previous" onClick={() => cmd({ type: 'previous' })} className="tap grid size-14 place-items-center text-white"><SkipBack size={32} fill="currentColor" /></button>
              <button aria-label={s.paused ? 'Play' : 'Pause'} onClick={() => cmd({ type: 'togglePlay' })}
                className="play-big tap grid size-[76px] place-items-center rounded-full bg-white text-black">
                <span key={String(s.paused)} className="icon-swap">{s.paused ? <Play size={34} fill="currentColor" className="ml-1" /> : <Pause size={34} fill="currentColor" />}</span>
              </button>
              <button aria-label="Next" onClick={() => cmd({ type: 'next' })} className="tap grid size-14 place-items-center text-white"><SkipForward size={32} fill="currentColor" /></button>
              <RepeatButton />
            </div>

            <div className="flex items-center justify-between px-2 pt-3 text-white/60">
              <span className="np-tool grid size-10 place-items-center"><PlaybackMenu /></span>
              {s.album
                ? <button onClick={() => { openAlbum({ title: s.album, artist: s.artist, browseId: s.albumId || undefined }); close() }}
                    className="tap flex min-w-0 max-w-[60%] items-center gap-1.5 rounded-full bg-white/[.07] px-3 py-1.5 text-[12.5px] font-medium text-white/70"><Disc3 size={15} className="shrink-0" /><span className="truncate">{s.album}</span></button>
                : <span />}
              <button onClick={() => setPane(current === 'queue' ? (wide ? 'lyrics' : 'song') : 'queue')} aria-label="Up next" aria-pressed={current === 'queue'}
                className={`tap grid size-10 place-items-center ${current === 'queue' ? 'text-accent' : ''}`}><ListMusic size={22} /></button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function RepeatButton() {
  const repeat = usePlayer((s) => s.repeat)
  const Icon = repeat === 'ONE' ? Repeat1 : Repeat
  return (
    <button aria-label="Repeat" aria-pressed={repeat !== 'NONE'} onClick={() => cmd({ type: 'repeat' })}
      className={`tap relative grid size-11 place-items-center ${repeat !== 'NONE' ? 'text-accent' : 'text-white/55'}`}>
      <Icon size={21} />{repeat !== 'NONE' && <i className="absolute bottom-0.5 size-1 rounded-full bg-accent" />}
    </button>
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
function ArtWash({ src }: { src: string | null }) {
  const [layers, setLayers] = useState<{ id: number; img: HTMLImageElement; on: boolean }[]>([])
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
      <div className="absolute inset-0 bg-gradient-to-b from-black/25 via-black/50 to-black/90" />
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
  const [status, setStatus] = useState<LoginStatus>({ kind: 'idle' })
  const [menu, setMenu] = useState(false)
  const [signIn, setSignIn] = useState(false)
  useBack(signIn, () => setSignIn(false))
  const [note, setNote] = useState<string | null>(null)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => window.ytm.onLoginStatus((st) => {
    setStatus(st)
    if (st.kind === 'done') { setSignIn(false); toast('Signed in to YouTube Music') }
  }), [])
  useEffect(() => { if (loggedIn) setSignIn(false) }, [loggedIn])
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

  const busy = status.kind === 'waiting' || status.kind === 'importing'
  const text = status.kind === 'waiting' ? 'Finish signing in on the Google screen.'
    : status.kind === 'importing' ? 'Finishing sign-in…'
    : status.kind === 'failed' ? status.message
    : note
  const importFile = async () => {
    setNote(null)
    const r = await window.ytm.importCookies()
    if (r && !r.ok) setNote(r.message ?? 'Import failed.')
  }
  return (<>
    <button onClick={onSettings} aria-label="Settings" className="tap grid size-10 place-items-center rounded-full text-white/60"><Gear size={20} /></button>
    <button onClick={() => setSignIn(true)} className="lens tap h-10 rounded-full px-4 text-[14px] font-semibold">Sign in</button>
    {signIn && (
      <div className="fade-in fixed inset-0 z-[220] flex items-end bg-black/55" onMouseDown={() => !busy && setSignIn(false)}>
        <div role="dialog" aria-label="Sign in" onMouseDown={(e) => e.stopPropagation()} className="menu-pop sheet-in w-full rounded-t-[30px] p-6 pb-[calc(var(--sab,0px)+28px)]">
          <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-white/25" />
          <h2 className="text-[22px] font-extrabold tracking-tight">Sign in to YouTube Music</h2>
          <p className="mt-1.5 text-[14px] leading-snug text-white/70">Triad plays from your own YouTube Music account: your likes, playlists and library.</p>
          <button disabled={busy} onClick={() => { setNote(null); window.ytm.signIn() }}
            className="tap mt-5 h-[52px] w-full rounded-full bg-white text-[16px] font-bold text-black disabled:opacity-50">{busy ? 'Signing in…' : 'Sign in with Google'}</button>
          <button disabled={busy} onClick={importFile} className="tap mt-2.5 h-12 w-full rounded-full bg-white/10 text-[14.5px] font-semibold disabled:opacity-50">Use a cookies.txt file instead</button>
          {text && <p className={`mt-3 text-[13.5px] leading-snug ${status.kind === 'failed' ? 'text-[#e69a9a]' : 'text-white/70'}`}>{text}</p>}
          <p className="mt-4 text-[12px] leading-snug text-mute">If Google says the app isn’t secure: on a computer where you’re signed in to music.youtube.com, export a cookies.txt with a “Get cookies.txt” browser extension, copy it to this phone, and use the second button.</p>
        </div>
      </div>
    )}
  </>)
}
