import { useEffect, useState } from 'react'
import { Check, Library, MessageSquareQuote, Users } from 'lucide-react'
import { create } from 'zustand'
import type { LoginStatus } from '@shared/types'
import { usePlayer } from '@/lib/store'
import { haptic } from '@/lib/haptics'

/**
 * The welcome / sign-in screen: shown the first time Triad opens without an account, and whenever "Sign in" is tapped.
 * Signing in happens on Google's own page (Triad never sees the password); this screen waits for it and celebrates.
 */
const SEEN = 'triad:welcomed'
const seen = () => {
  try {
    if (localStorage.getItem(SEEN) === '1') return true
    // used Triad before this screen existed: not a first run
    if (localStorage.getItem('triad:last-session') || localStorage.getItem('triad:listening')) { localStorage.setItem(SEEN, '1'); return true }
    return false
  } catch { return true }
}
const markSeen = () => { try { localStorage.setItem(SEEN, '1') } catch { /* ignore */ } }

// a fresh install opens straight onto the welcome screen (no waiting to find out there's no account)
export const useWelcome = create<{ open: boolean }>(() => ({ open: !seen() }))
export const openWelcome = () => useWelcome.setState({ open: true })

/** first run: if after a moment there's still no account (and the welcome was never dismissed), show it */
export function useFirstRunWelcome() {
  const loggedIn = usePlayer((s) => s.loggedIn)
  useEffect(() => {
    if (loggedIn) { markSeen(); return }
    if (seen()) return
    useWelcome.setState({ open: true })
  }, [loggedIn])
}

const FEATURES = [
  [Library, 'Your whole library', 'Likes, playlists and mixes from your YouTube Music account.'],
  [MessageSquareQuote, 'Lyrics that follow along', 'Synced word for word. Tap a line to jump there.'],
  [Users, 'Listen together', 'Start a party and friends hear exactly what you hear.']
] as const

export function Welcome() {
  const open = useWelcome((s) => s.open)
  const loggedIn = usePlayer((s) => s.loggedIn)
  const [status, setStatus] = useState<LoginStatus>({ kind: 'idle' })
  const [done, setDone] = useState(false)
  const [leaving, setLeaving] = useState(false)

  const close = () => { if (leaving) return; markSeen(); setLeaving(true); setTimeout(() => { useWelcome.setState({ open: false }); setLeaving(false); setDone(false); setStatus({ kind: 'idle' }) }, 420) }

  useEffect(() => window.ytm.onLoginStatus((st) => { setStatus(st); if (st.kind === 'done') { setDone(true); haptic('confirm') } }), [])
  useEffect(() => { if (open && loggedIn) { setDone(true); const t = setTimeout(close, 1400); return () => clearTimeout(t) } }, [open, loggedIn])   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {                                                // Android back = "Not now"
    if (!open) return
    const prev = window.__triadWelcomeBack
    window.__triadWelcomeBack = () => { close(); return true }
    return () => { window.__triadWelcomeBack = prev }
  }, [open])                                                       // eslint-disable-line react-hooks/exhaustive-deps

  if (!open) return null
  const busy = status.kind === 'waiting' || status.kind === 'importing'
  const note = status.kind === 'waiting' ? 'Finish signing in on the Google screen…'
    : status.kind === 'importing' ? 'Almost there…'
    : status.kind === 'failed' ? status.message : null

  return (
    <div role="dialog" aria-label="Welcome to Triad" className={`welcome fixed inset-0 z-[260] flex flex-col overflow-y-auto overscroll-none ${leaving ? 'welcome-out' : 'welcome-in'}`}>
      {/* the drifting colours are clipped, so their movement never makes the page scrollable */}
      <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden"><div className="welcome-bg absolute inset-0" /></div>
      <div className="welcome-pad relative mx-auto flex w-full max-w-[460px] flex-1 flex-col px-7">
        <div className="flex flex-1 flex-col justify-center py-8">
          <div className="welcome-logo mb-7 text-white"><BigLogo /></div>
          {done ? (
            <div className="w-rise">
              <div className="mb-5 grid size-16 place-items-center rounded-full bg-white text-black"><Check size={34} strokeWidth={3} /></div>
              <h1 className="text-[34px] font-extrabold leading-[1.05] tracking-tight">You’re in.</h1>
              <p className="mt-3 text-[17px] leading-snug text-white/65">Loading your music…</p>
            </div>
          ) : (<>
            <h1 className="w-rise text-[40px] font-extrabold leading-[1.02] tracking-tight" style={{ animationDelay: '80ms' }}>Welcome<br />to Triad.</h1>
            <p className="w-rise mt-3 text-[17px] leading-snug text-white/65" style={{ animationDelay: '160ms' }}>Your YouTube Music, beautifully done.</p>
            <ul className="mt-9 space-y-5">
              {FEATURES.map(([Icon, title, text], i) => (
                <li key={title} className="w-rise flex items-start gap-4" style={{ animationDelay: `${260 + i * 90}ms` }}>
                  <span className="welcome-icon grid size-11 shrink-0 place-items-center rounded-[14px]"><Icon size={21} /></span>
                  <span className="min-w-0 pt-0.5">
                    <span className="block text-[16px] font-semibold">{title}</span>
                    <span className="block text-[14px] leading-snug text-white/55">{text}</span>
                  </span>
                </li>
              ))}
            </ul>
          </>)}
        </div>

        {!done && (
          <div className="w-rise welcome-actions pb-2" style={{ animationDelay: '560ms' }}>
            {note && <p className={`mb-3 text-center text-[14px] leading-snug ${status.kind === 'failed' ? 'text-[#f0a3a3]' : 'text-white/70'}`}>{note}</p>}
            <button disabled={busy} onClick={() => { haptic('light'); window.ytm.signIn() }}
              className="tap flex h-[56px] w-full items-center justify-center gap-3 rounded-full bg-white text-[17px] font-bold text-black disabled:opacity-60">
              <GoogleG />{busy ? 'Signing in…' : 'Continue with Google'}
            </button>
            <button onClick={close} className="tap mt-2 h-12 w-full rounded-full text-[15px] font-semibold text-white/70">Not now</button>
            <p className="mt-2 text-center text-[12px] leading-snug text-white/40">You sign in on Google’s own page. Triad never sees your password.</p>
          </div>
        )}
      </div>
    </div>
  )
}

/** the three-line mark, large, bars sliding in */
function BigLogo() {
  const bars: [number, number, number][] = [[24, 0, 80], [118, 0, 170], [0, 79, 173], [186, 79, 174], [73, 160, 174], [261, 160, 76]]
  return (
    <svg width="96" height="50" viewBox="0 0 360 186" fill="currentColor" aria-label="Triad" role="img" className="overflow-visible">
      {bars.map(([x, y, w], i) => <rect key={i} className="w-bar" style={{ animationDelay: `${i * 70}ms`, ['--from' as string]: i % 2 ? '40px' : '-40px' }} x={x} y={y} width={w} height="26" rx="13" />)}
    </svg>
  )
}

function GoogleG() {
  return (
    <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden>
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  )
}

declare global { interface Window { __triadWelcomeBack?: () => boolean } }
