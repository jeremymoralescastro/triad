import { create } from 'zustand'
import { usePlayer } from './store'
import { toast } from './view'

/**
 * Sleep timer: pause after a set time, or when the current song ends.
 * Checked on every player update (those keep arriving while music plays, even with the app in the background) and every few seconds.
 */
type Sleep = { until: number | null; endOfSong: boolean; songId: string | null }
export const useSleep = create<Sleep>(() => ({ until: null, endOfSong: false, songId: null }))

export function setSleep(choice: number | 'end' | null) {
  if (choice === null) { useSleep.setState({ until: null, endOfSong: false, songId: null }); toast('Sleep timer off'); return }
  if (choice === 'end') { useSleep.setState({ until: null, endOfSong: true, songId: usePlayer.getState().videoId }); toast('Music stops when this song ends'); return }
  useSleep.setState({ until: Date.now() + choice * 60_000, endOfSong: false, songId: null })
  toast(`Music stops in ${choice < 60 ? `${choice} minutes` : choice === 60 ? '1 hour' : `${choice / 60} hours`}`)
}

const stop = (why: string) => {
  useSleep.setState({ until: null, endOfSong: false, songId: null })
  if (!usePlayer.getState().paused) window.ytm.command({ type: 'pause' })
  toast(why)
}
function check() {
  const sl = useSleep.getState()
  if (!sl.until && !sl.endOfSong) return
  const s = usePlayer.getState()
  if (sl.until && Date.now() >= sl.until) return stop('Sleep timer: music paused')
  if (sl.endOfSong && !s.adActive) {
    const left = s.duration - s.currentTime
    if (s.videoId && sl.songId && s.videoId !== sl.songId) return stop('Sleep timer: music paused')      // the song ended and the next one began
    if (!s.paused && s.duration > 5 && left < 1.2) return stop('Sleep timer: music paused')
  }
}
let started = false
export function startSleepWatch() {
  if (started) return
  started = true
  usePlayer.subscribe(check)
  setInterval(check, 3000)
}

/** minutes left, rounded up (null when no timer) */
export function useSleepLabel(): string | null {
  const { until, endOfSong } = useSleep()
  if (endOfSong) return 'End of song'
  if (!until) return null
  const m = Math.max(1, Math.ceil((until - Date.now()) / 60_000))
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ''}`.trim() : `${m} min`
}
