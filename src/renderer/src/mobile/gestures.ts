import { createElement, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import type { QueueItem } from '@shared/types'
import { haptic } from '@/lib/haptics'
import { toast } from '@/lib/view'

/**
 * Swipe a song row: right = add to the queue, left = like it. Rows opt in with a `data-swipe` attribute holding the song
 * (TrackTable sets it on Android). The row follows the finger with a coloured hint behind it, and snaps back.
 */
export function useRowSwipe() {
  useEffect(() => {
    let row: HTMLElement | null = null
    let start: { x: number; y: number } | null = null
    let axis: 'x' | 'y' | null = null
    let dx = 0, armed = false, swallowUntil = 0
    const TRIGGER = 84

    const reset = (animate = true) => {
      if (row) {
        const r = row
        r.style.transition = animate ? 'transform .32s cubic-bezier(.2,.9,.25,1)' : ''
        r.style.transform = ''
        r.removeAttribute('data-swiping')
        setTimeout(() => { r.style.transition = '' }, 340)
      }
      row = null; start = null; axis = null; dx = 0; armed = false
    }
    const down = (e: TouchEvent) => {
      if (e.touches.length !== 1) return
      const el = (e.target as Element).closest?.('[data-swipe]') as HTMLElement | null
      if (!el) return
      row = el; start = { x: e.touches[0].clientX, y: e.touches[0].clientY }; axis = null; dx = 0; armed = false
    }
    const move = (e: TouchEvent) => {
      if (!row || !start) return
      const t = e.touches[0], x = t.clientX - start.x, y = t.clientY - start.y
      if (!axis && Math.hypot(x, y) > 10) axis = Math.abs(x) > Math.abs(y) * 1.3 ? 'x' : 'y'
      if (axis !== 'x') return
      dx = x
      const shown = Math.sign(x) * Math.min(130, Math.abs(x) * 0.75)
      row.style.transition = 'none'
      row.style.transform = `translateX(${shown}px)`
      row.setAttribute('data-swiping', x > 0 ? 'right' : 'left')
      const now = Math.abs(x) > TRIGGER
      if (now !== armed) { armed = now; if (now) haptic('tick') }
      row.toggleAttribute('data-armed', armed)
    }
    const up = () => {
      if (!row) return
      if (axis === 'x') swallowUntil = Date.now() + 400                // the lift after a swipe isn't a tap
      if (axis === 'x' && armed) {
        try {
          const song = JSON.parse(row.dataset.swipe || '{}') as QueueItem & { album?: string }
          if (dx > 0) {
            window.ytm.command({ type: 'queueAdd', next: false, item: { videoId: song.videoId, title: song.title, artist: song.artist ?? '', thumbnail: song.thumbnail } })
            toast(`Added “${song.title}” to the queue`)
          } else {
            void window.ytm.rpc('addToPlaylist', { playlistId: 'LM', videoId: song.videoId }).then(() => {
              window.dispatchEvent(new CustomEvent('triad:likes', { detail: { videoId: song.videoId, liked: true, item: { kind: 'song', title: song.title, subtitle: song.artist, artist: song.artist, videoId: song.videoId, thumbnail: song.thumbnail, album: song.album } } }))
              toast(`Liked “${song.title}”`)
            }).catch(() => toast('Couldn’t like that song'))
          }
          haptic('confirm')
        } catch { /* ignore */ }
      }
      row.removeAttribute('data-armed')
      reset()
    }
    const click = (e: MouseEvent) => { if (Date.now() < swallowUntil) { e.preventDefault(); e.stopPropagation() } }
    document.addEventListener('touchstart', down, { passive: true })
    document.addEventListener('touchmove', move, { passive: true })
    document.addEventListener('touchend', up)
    document.addEventListener('touchcancel', () => reset())
    window.addEventListener('click', click, true)
    return () => {
      document.removeEventListener('touchstart', down); document.removeEventListener('touchmove', move)
      document.removeEventListener('touchend', up); window.removeEventListener('click', click, true)
    }
  }, [])
}

/**
 * Pull down at the top of a page to reload it. Returns the little spinner to put at the top of the scroller.
 */
export function usePullToRefresh(scroller: RefObject<HTMLDivElement | null>, refresh: () => void): ReactNode {
  const [pull, setPull] = useState(0)
  const [spinning, setSpinning] = useState(false)
  const st = useRef<{ y: number; on: boolean; armed: boolean } | null>(null)
  const cb = useRef(refresh); cb.current = refresh
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const down = (e: TouchEvent) => { st.current = el.scrollTop <= 0 && e.touches.length === 1 ? { y: e.touches[0].clientY, on: false, armed: false } : null }
    const move = (e: TouchEvent) => {
      const s = st.current; if (!s) return
      const d = e.touches[0].clientY - s.y
      if (d <= 0 || el.scrollTop > 0) { if (s.on) setPull(0); st.current = s.on ? { ...s, on: false } : s; return }
      s.on = true
      const p = Math.min(110, d * 0.45)
      setPull(p)
      const armed = p > 64
      if (armed !== s.armed) { s.armed = armed; if (armed) haptic('tick') }
    }
    const up = () => {
      const s = st.current; st.current = null
      if (!s?.on) return
      if (s.armed) {
        setSpinning(true); setPull(56); haptic('confirm'); cb.current()
        setTimeout(() => { setSpinning(false); setPull(0) }, 900)
      } else setPull(0)
    }
    el.addEventListener('touchstart', down, { passive: true })
    el.addEventListener('touchmove', move, { passive: true })
    el.addEventListener('touchend', up); el.addEventListener('touchcancel', up)
    return () => { el.removeEventListener('touchstart', down); el.removeEventListener('touchmove', move); el.removeEventListener('touchend', up); el.removeEventListener('touchcancel', up) }
  })
  if (!pull && !spinning) return null
  return createElement('div', { 'aria-hidden': true, className: 'ptr pointer-events-none absolute inset-x-0 z-10 flex justify-center', style: { top: 0, transform: `translateY(calc(var(--sat, 0px) + ${pull}px))`, transition: st.current?.on ? 'none' : 'transform .3s cubic-bezier(.2,.9,.25,1)' } },
    createElement('span', { className: `ptr-dot grid size-9 place-items-center rounded-full ${spinning ? 'ptr-spin' : ''}`, style: { opacity: Math.min(1, pull / 50), transform: spinning ? undefined : `rotate(${pull * 4}deg)` } },
      createElement('span', { className: 'ptr-ring block size-[18px] rounded-full' })))
}
