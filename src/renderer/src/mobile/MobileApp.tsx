import { useEffect, useRef, useState, type MouseEvent as RMouseEvent } from 'react'
import { ArrowLeft, ChevronDown, Disc3, Ellipsis, Heart, House, Library, ListMusic, Mic2, Pause, Play, Repeat, Repeat1, Search as SearchIcon, Settings as Gear, Shuffle, SkipBack, SkipForward } from 'lucide-react'
import type { Item, LoginStatus } from '@shared/types'
import { usePlayer } from '@/lib/store'
import { useRpc } from '@/lib/useRpc'
import { openAlbum, openArtist, openSongMenu, openTarget, toast, type View } from '@/lib/view'
import { cleanTitle } from '@/lib/title'
import { Wallpaper } from '@/components/Wallpaper'
import { Thumb } from '@/components/Thumb'
import { SearchBox } from '@/components/SearchBox'
import { PartyButton } from '@/components/PartyButton'
import { HomeStats } from '@/components/HomeStats'
import { LibraryPanel } from '@/components/LibraryPanel'
import { LyricsPanel } from '@/components/LyricsPanel'
import { QueuePanel } from '@/components/QueueBar'
import { PlaybackMenu } from '@/components/PlaybackMenu'
import { ScrubBar, useLiveTime } from '@/components/ScrubBar'
import { SettingsDialog } from '@/components/SettingsDialog'
import { SongMenuHost } from '@/components/SongMenu'
import { ShelfView } from '@/views/ShelfView'
import { ArtistView } from '@/views/ArtistView'
import { PlaylistView } from '@/views/PlaylistView'
import { ErrorBoundary } from './ErrorBoundary'

type Tab = 'home' | 'search' | 'library'

/** Screens that the Android back button should close, newest last (Now Playing, queue, settings, sign-in). */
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
const POPUP = '.menu-pop:not([aria-label="Settings"]):not([aria-label="Queue"]):not([aria-label="Sign in"])'
const cmd = (c: Parameters<typeof window.ytm.command>[0]) => window.ytm.command(c)
const greeting = () => {
  const h = new Date().getHours()
  return h < 5 ? 'Still up?' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
}

/**
 * Triad on a phone: the desktop views (home, search, artist, playlist, library, lyrics, queue, settings) in a one-column layout,
 * with tabs at the bottom, a mini player above them, and a full-screen Now Playing sheet.
 */
export function MobileApp() {
  const [tab, setTab] = useState<Tab>('home')
  const [stack, setStack] = useState<View[]>([])                 // artist / album / playlist pages opened on top of the tab
  const [query, setQuery] = useState('')
  const [submitted, setSubmitted] = useState('')
  const [sheet, setSheet] = useState(false)                       // Now Playing
  const [settings, setSettings] = useState(false)
  const notice = usePlayer((s) => s.notice)
  useEffect(() => { if (notice) toast(notice.slice(notice.indexOf('|') + 1)) }, [notice])
  const scroller = useRef<HTMLDivElement>(null)

  const top = stack[stack.length - 1]
  const push = (v: View) => { setStack((s) => [...s, v]); setSheet(false) }
  const open = (it: Item) => { const v = openTarget(it); if (v) push(v) }
  const goTab = (t: Tab) => { setStack([]); setTab(t); if (t === tab) scroller.current?.scrollTo({ top: 0, behavior: 'smooth' }) }
  useEffect(() => { scroller.current?.scrollTo({ top: 0 }) }, [top, tab])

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
  useBack(sheet, () => setSheet(false))
  useBack(settings, () => setSettings(false))
  const backState = useRef({ stack, tab })
  backState.current = { stack, tab }
  useEffect(() => {
    window.__triadBack = () => {
      const s = backState.current
      if (document.querySelector(POPUP)) { document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); return true }
      if (backHandlers.length) { backHandlers[backHandlers.length - 1](); return true }
      if (s.stack.length) { setStack((st) => st.slice(0, -1)); return true }
      if (s.tab !== 'home') { setTab('home'); return true }
      return false
    }
    return () => { window.__triadBack = undefined }
  }, [])

  useLongPress()

  const title = top ? '' : tab === 'home' ? greeting() : tab === 'search' ? 'Search' : 'Library'

  return (
    <div className="relative flex h-full flex-col">
      <Wallpaper />
      <header className="relative z-10 flex h-14 shrink-0 items-center gap-2 px-3">
        {top ? (
          <button onClick={() => setStack((s) => s.slice(0, -1))} aria-label="Back"
            className="glass grid size-10 shrink-0 place-items-center rounded-full text-white/90"><ArrowLeft size={20} /></button>
        ) : <h1 className="truncate text-[24px] font-bold tracking-tight">{title}</h1>}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <PartyButton />
          <MobileAccount onSettings={() => setSettings(true)} />
        </div>
      </header>

      <main className="relative min-h-0 flex-1">
        {!top && tab === 'library' ? (
          <div className="h-full px-2 pb-2"><ErrorBoundary><LibraryPanel view={{ name: 'home' }} go={push} wide /></ErrorBoundary></div>
        ) : (<>
          {top && (top.name === 'playlist' || top.name === 'artist') &&
            <div aria-hidden className="hdr-glow pointer-events-none absolute inset-x-0 top-0 h-[360px] bg-gradient-to-b from-brand/55 via-brand/20 to-transparent" />}
          <div ref={scroller} className="relative h-full overflow-y-auto px-3 pb-6 pt-1">
            <ErrorBoundary key={`${tab}|${stack.length}`}>
            {top?.name === 'artist' && <ArtistView key={top.browseId ?? top.artistName} browseId={top.browseId} name={top.artistName} onOpen={open} />}
            {top?.name === 'playlist' && <PlaylistView key={top.browseId} view={top} onOpen={open} />}
            {!top && tab === 'home' && (<><HomeStats /><ShelfView method="home" args={undefined} onOpen={open} /></>)}
            {!top && tab === 'search' && (<>
              <div className="relative z-20 mb-4"><SearchBox query={query} setQuery={setQuery} onSubmit={(q) => setSubmitted(q)} /></div>
              {submitted
                ? <ShelfView key={submitted} method="search" args={{ query: submitted }} onOpen={open} empty={`No results for “${submitted}”.`} />
                : <p className="text-mute">Search songs, artists, albums and playlists.</p>}
            </>)}
            </ErrorBoundary>
          </div>
        </>)}
      </main>

      <MiniPlayer onOpen={() => setSheet(true)} />
      <nav className="relative z-10 grid h-16 shrink-0 grid-cols-3 px-2 pb-1" aria-label="Sections">
        {([['home', 'Home', House], ['search', 'Search', SearchIcon], ['library', 'Library', Library]] as const).map(([k, label, Icon]) => {
          const on = tab === k && !top
          return (
            <button key={k} onClick={() => goTab(k)} aria-current={on ? 'page' : undefined}
              className={`flex flex-col items-center justify-center gap-0.5 text-[11.5px] font-semibold transition-colors ${on ? 'text-white' : 'text-white/55'}`}>
              <Icon size={22} className={on ? 'text-accent' : ''} />{label}
            </button>
          )
        })}
      </nav>

      {sheet && <NowPlaying onClose={() => setSheet(false)} />}
      {settings && <SettingsDialog onClose={() => setSettings(false)} />}
      <SongMenuHost />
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
        target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: start.x, clientY: start.y }))
        start = null
      }, 550)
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

/* ---------------------------------------------------------------- mini player ---------------------------------------------------------------- */
function MiniPlayer({ onOpen }: { onOpen: () => void }) {
  const s = usePlayer()
  const live = useLiveTime()
  if (!s.videoId && !s.title) return null
  const liked = s.likeStatus === 'LIKE'
  const pct = s.duration ? Math.min(100, (live / s.duration) * 100) : 0
  const stop = (f: () => void) => (e: { stopPropagation(): void }) => { e.stopPropagation(); f() }
  return (
    <div role="button" tabIndex={0} onClick={onOpen} aria-label="Open Now Playing"
      className="glass relative z-10 mx-2 mb-1 flex h-16 shrink-0 items-center gap-3 overflow-hidden rounded-2xl pl-2 pr-1">
      <span className="size-12 shrink-0 overflow-hidden rounded-xl bg-hover"><Thumb src={s.artwork} /></span>
      <span key={s.videoId ?? 'none'} className="now-in min-w-0 flex-1">
        <span className="block truncate text-[14.5px] font-semibold">{s.adActive ? 'Skipping an ad…' : cleanTitle(s.title, s.artist) || 'Nothing playing'}</span>
        <span className="block truncate text-[12.5px] text-mute">{s.artist}</span>
      </span>
      <button onClick={stop(() => cmd({ type: 'like' }))} aria-label="Like" aria-pressed={liked}
        className={`grid size-10 shrink-0 place-items-center rounded-full ${liked ? 'text-accent' : 'text-white/70'}`}><Heart size={20} fill={liked ? 'currentColor' : 'none'} /></button>
      <button onClick={stop(() => cmd({ type: 'togglePlay' }))} aria-label={s.paused ? 'Play' : 'Pause'}
        className="grid size-11 shrink-0 place-items-center rounded-full text-white">{s.paused ? <Play size={24} fill="currentColor" /> : <Pause size={24} fill="currentColor" />}</button>
      <button onClick={stop(() => cmd({ type: 'next' }))} aria-label="Next"
        className="grid size-10 shrink-0 place-items-center rounded-full text-white/90"><SkipForward size={21} fill="currentColor" /></button>
      <span aria-hidden className="absolute inset-x-3 bottom-0 h-[2px] rounded-full bg-white/10">
        <span className="block h-full rounded-full bg-accent" style={{ width: `${pct}%` }} />
      </span>
    </div>
  )
}

/* ---------------------------------------------------------------- Now Playing ---------------------------------------------------------------- */
function NowPlaying({ onClose }: { onClose: () => void }) {
  const s = usePlayer()
  const [pane, setPane] = useState<'art' | 'lyrics'>('art')
  const [queue, setQueue] = useState(false)
  useBack(queue, () => setQueue(false))
  const liked = s.likeStatus === 'LIKE'
  const RepeatIcon = s.repeat === 'ONE' ? Repeat1 : Repeat
  const more = (e: RMouseEvent) => s.videoId && openSongMenu({ videoId: s.videoId, title: s.title, artist: s.artist, album: s.album, albumId: s.albumId, thumbnail: s.artwork ?? undefined }, e)
  // swipe down on the top half to close
  const startY = useRef<number | null>(null)

  return (
    <div role="dialog" aria-label="Now playing" className="np-in fixed inset-0 z-[150] flex flex-col overflow-hidden bg-black"
      onTouchStart={(e) => { startY.current = e.touches[0].clientY < window.innerHeight * 0.45 ? e.touches[0].clientY : null }}
      onTouchEnd={(e) => { if (startY.current !== null && e.changedTouches[0].clientY - startY.current > 90) onClose(); startY.current = null }}>
      <div aria-hidden className="absolute inset-0 opacity-60">
        <span className="absolute -inset-1/4 block blur-3xl saturate-150"><Thumb src={s.artwork} /></span>
        <span className="absolute inset-0 bg-gradient-to-b from-black/30 via-black/55 to-black" />
      </div>

      <div className="relative flex h-14 shrink-0 items-center justify-between px-3">
        <button onClick={onClose} aria-label="Close Now Playing" className="grid size-10 place-items-center rounded-full text-white/90"><ChevronDown size={26} /></button>
        <span className="text-[12px] font-semibold uppercase tracking-widest text-white/60">Now playing</span>
        <button onClick={more} aria-label="More options" className="grid size-10 place-items-center rounded-full text-white/90"><Ellipsis size={22} /></button>
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col px-6">
        <div className="flex min-h-0 flex-1 items-center justify-center py-3">
          {pane === 'lyrics'
            ? <div className="h-full w-full"><ErrorBoundary label="Couldn’t show lyrics."><LyricsPanel embedded /></ErrorBoundary></div>
            : <div key={s.videoId ?? 'none'} className="now-in aspect-square max-h-full w-full max-w-[420px] overflow-hidden rounded-[28px] bg-hover shadow-[0_30px_60px_rgba(0,0,0,.6)]"><Thumb src={s.artwork} /></div>}
        </div>

        <div className="flex items-center gap-3 pt-2">
          <div className="min-w-0 flex-1">
            <div className="truncate text-[22px] font-bold tracking-tight">{s.adActive ? 'Skipping an ad…' : cleanTitle(s.title, s.artist) || 'Nothing playing'}</div>
            {s.artist && <button onClick={() => openArtist({ name: s.artist })} className="max-w-full truncate text-[15px] text-white/70">{s.artist}</button>}
          </div>
          {s.album && <button aria-label="Go to album" onClick={() => openAlbum({ title: s.album, artist: s.artist, browseId: s.albumId || undefined })}
            className="grid size-10 shrink-0 place-items-center rounded-full text-white/70"><Disc3 size={21} /></button>}
          <button onClick={() => cmd({ type: 'like' })} aria-label="Like" aria-pressed={liked}
            className={`grid size-10 shrink-0 place-items-center rounded-full ${liked ? 'text-accent' : 'text-white/70'}`}><Heart size={23} fill={liked ? 'currentColor' : 'none'} /></button>
        </div>

        <div className="np-scrub pt-3"><ScrubBar /></div>

        <div className="flex items-center justify-between px-1 pb-2 pt-3">
          <button aria-label="Shuffle" aria-pressed={s.shuffle} onClick={() => cmd({ type: 'shuffle' })}
            className={`grid size-11 place-items-center ${s.shuffle ? 'text-accent' : 'text-white/60'}`}><Shuffle size={21} /></button>
          <button aria-label="Previous" onClick={() => cmd({ type: 'previous' })} className="grid size-12 place-items-center text-white"><SkipBack size={30} fill="currentColor" /></button>
          <button aria-label={s.paused ? 'Play' : 'Pause'} onClick={() => cmd({ type: 'togglePlay' })}
            className="lens grid size-[72px] place-items-center rounded-full text-white active:scale-95">{s.paused ? <Play size={32} fill="currentColor" /> : <Pause size={32} fill="currentColor" />}</button>
          <button aria-label="Next" onClick={() => cmd({ type: 'next' })} className="grid size-12 place-items-center text-white"><SkipForward size={30} fill="currentColor" /></button>
          <button aria-label="Repeat" aria-pressed={s.repeat !== 'NONE'} onClick={() => cmd({ type: 'repeat' })}
            className={`grid size-11 place-items-center ${s.repeat !== 'NONE' ? 'text-accent' : 'text-white/60'}`}><RepeatIcon size={21} /></button>
        </div>

        <div className="flex items-center justify-around pb-6 pt-1 text-white/70">
          <span className="grid size-11 place-items-center [&_svg]:size-[22px]"><PlaybackMenu /></span>
          <button onClick={() => setPane((p) => (p === 'lyrics' ? 'art' : 'lyrics'))} aria-pressed={pane === 'lyrics'} aria-label="Lyrics"
            className={`grid size-11 place-items-center ${pane === 'lyrics' ? 'text-accent' : ''}`}><Mic2 size={22} /></button>
          <button onClick={() => setQueue(true)} aria-label="Queue" className="grid size-11 place-items-center"><ListMusic size={23} /></button>
        </div>
      </div>
      {queue && <QueuePanel onClose={() => setQueue(false)} />}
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
          className="lens grid size-10 place-items-center rounded-full text-[16px] font-bold">{(name[0] ?? '♪').toUpperCase()}</button>
        {menu && (
          <div role="menu" className="menu-pop absolute right-0 top-[48px] z-50 w-52 rounded-2xl p-1.5">
            {name && <div className="truncate px-3 pb-1.5 pt-1 text-[12.5px] text-mute">Signed in as {name}</div>}
            <button role="menuitem" onClick={() => { setMenu(false); onSettings() }} className="w-full rounded-xl px-3 py-2.5 text-left text-[14.5px] hover:bg-white/10">Settings</button>
            <button role="menuitem" onClick={() => { setMenu(false); void window.ytm.signOut() }} className="w-full rounded-xl px-3 py-2.5 text-left text-[14.5px] hover:bg-white/10">Sign out</button>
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
    <button onClick={onSettings} aria-label="Settings" className="grid size-10 place-items-center rounded-full text-white/60"><Gear size={20} /></button>
    <button onClick={() => setSignIn(true)} className="lens h-10 rounded-full px-4 text-[14px] font-semibold">Sign in</button>
    {signIn && (
      <div className="fixed inset-0 z-[220] flex items-end bg-black/50" onMouseDown={() => !busy && setSignIn(false)}>
        <div role="dialog" aria-label="Sign in" onMouseDown={(e) => e.stopPropagation()} className="menu-pop np-in w-full rounded-t-[28px] p-5 pb-8">
          <h2 className="text-[20px] font-bold tracking-tight">Sign in to YouTube Music</h2>
          <p className="mt-1.5 text-[13.5px] leading-snug text-white/70">Triad plays from your own YouTube Music account: your likes, playlists and library.</p>
          <button disabled={busy} onClick={() => { setNote(null); window.ytm.signIn() }}
            className="blue-glass mt-4 h-12 w-full rounded-full text-[15px] font-semibold disabled:opacity-50">{busy ? 'Signing in…' : 'Sign in with Google'}</button>
          <button disabled={busy} onClick={importFile} className="mt-2 h-11 w-full rounded-full bg-white/10 text-[14px] font-medium disabled:opacity-50">Use a cookies.txt file instead</button>
          {text && <p className={`mt-3 text-[13px] leading-snug ${status.kind === 'failed' ? 'text-[#e69a9a]' : 'text-white/70'}`}>{text}</p>}
          <p className="mt-3 text-[12px] leading-snug text-mute">If Google says the app isn’t secure, export a cookies.txt from a computer where you’re signed in to music.youtube.com (a “Get cookies.txt” browser extension), copy it to this phone, and use the second button.</p>
        </div>
      </div>
    )}
  </>)
}
