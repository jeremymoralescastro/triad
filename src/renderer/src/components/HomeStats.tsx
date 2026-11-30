import { useEffect, useState } from 'react'
import type { StatsResult } from '@shared/types'
import { openArtist, openSongMenu } from '@/lib/view'
import { usePlayer } from '@/lib/store'
import { Thumb } from './Thumb'
import { PlayFab } from './PlayFab'
import { isAndroid } from '@/lib/platform'

/** "Your most played" – built from Triad's local listening history (nothing leaves this computer). */
export function HomeStats() {
  const [st, setSt] = useState<StatsResult | null>(null)
  const videoId = usePlayer((s) => s.videoId)
  useEffect(() => { window.ytm.stats().then(setSt).catch(() => setSt(null)) }, [videoId])   // refresh when the song changes

  if (!st) return null
  if (isAndroid) return <PhoneStats st={st} />
  if (!st.songs.length)
    return <p className="mb-8 rounded-2xl bg-white/[.04] p-4 text-[14px] text-mute">Listen to some songs in Triad and your most played songs and artists will show up here.</p>

  return (
    <div className="mb-9 flex flex-col gap-9">
      <section aria-label="Your most played songs">
        <h2 className="mb-3 text-[22px] font-bold tracking-tight">Your most played songs</h2>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-3">
          {st.songs.slice(0, 10).map((s, i) => (
            <button key={s.videoId} onContextMenu={(e) => openSongMenu({ videoId: s.videoId, title: s.title, artist: s.artist }, e)} onClick={() => window.ytm.command({ type: 'playTrack', videoId: s.videoId })}
              className="group relative rounded-lg bg-white/[.04] p-3 text-left transition-colors hover:bg-hover">
              <span className="absolute left-5 top-5 z-10 grid size-6 place-items-center rounded-full bg-black/65 text-[12px] font-bold">{i + 1}</span>
              <div className="relative">
                <div className="aspect-square overflow-hidden rounded-md bg-hover"><Thumb src={s.artwork} /></div>
                <PlayFab item={{ kind: 'song', videoId: s.videoId }} />
              </div>
              <div className="mt-3 truncate text-[14px] font-semibold">{s.title}</div>
              <div className="truncate text-[13px] text-mute">{s.artist} · {s.plays} {s.plays === 1 ? 'play' : 'plays'}</div>
            </button>
          ))}
        </div>
      </section>

      <section aria-label="Your most played artists">
        <h2 className="mb-3 text-[22px] font-bold tracking-tight">Your top artists</h2>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-3">
          {st.artists.slice(0, 8).map((a) => (
            <button key={a.name} onClick={() => openArtist({ name: a.name })}
              className="rounded-lg bg-white/[.04] p-3 text-left transition-colors hover:bg-hover">
              <div className="aspect-square overflow-hidden rounded-full bg-hover"><Thumb src={a.artwork} round /></div>
              <div className="mt-3 truncate text-[14px] font-semibold">{a.name}</div>
              <div className="truncate text-[13px] text-mute">{a.plays} {a.plays === 1 ? 'play' : 'plays'}</div>
            </button>
          ))}
        </div>
      </section>
    </div>
  )
}

/**
 * Phone layout: Spotify-style quick tiles of what you played lately (two columns, art + title), then your most played
 * songs and artists as rows you swipe sideways.
 */
function PhoneStats({ st }: { st: StatsResult }) {
  const cur = usePlayer((s) => s.videoId)
  const playing = usePlayer((s) => !s.paused)
  const recent = (st.recent ?? []).slice(0, 6)
  if (!recent.length && !st.songs.length)
    return <p className="mb-8 rounded-2xl bg-white/[.05] p-4 text-[14px] leading-snug text-white/60">Play some music and your recent songs, most played songs and top artists will show up here.</p>
  const play = (videoId: string) => window.ytm.command(videoId === cur ? { type: 'togglePlay' } : { type: 'playTrack', videoId })
  return (
    <div className="mb-8 flex flex-col gap-8">
      {recent.length > 0 && (
        <section aria-label="Recently played" className="grid grid-cols-2 gap-2">
          {recent.map((s, i) => (
            <button key={s.videoId} onClick={() => play(s.videoId)} onContextMenu={(e) => openSongMenu({ videoId: s.videoId, title: s.title, artist: s.artist, thumbnail: s.artwork ?? undefined }, e)}
              style={{ animationDelay: `${i * 35}ms` }}
              className="quick-tile tap flex h-14 min-w-0 items-center gap-2.5 overflow-hidden rounded-[10px] pr-2 text-left">
              <span className="size-14 shrink-0 overflow-hidden"><Thumb src={s.artwork} hires={160} /></span>
              <span className="min-w-0 flex-1">
                <span className={`line-clamp-2 text-[13px] font-semibold leading-tight ${s.videoId === cur ? 'text-accent' : ''}`}>{s.title}</span>
              </span>
              {s.videoId === cur && playing && <span aria-hidden className="eq-bars shrink-0"><i /><i /><i /></span>}
            </button>
          ))}
        </section>
      )}

      {st.songs.length > 0 && (
        <section aria-label="Your most played songs">
          <h2 className="mb-3 text-[22px] font-bold tracking-tight">On repeat</h2>
          <div className="no-scrollbar -mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-1" style={{ scrollPaddingInline: 16 }}>
            {st.songs.slice(0, 12).map((s) => (
              <button key={s.videoId} onClick={() => play(s.videoId)} onContextMenu={(e) => openSongMenu({ videoId: s.videoId, title: s.title, artist: s.artist }, e)}
                className="tap w-[148px] shrink-0 snap-start text-left">
                <div className="aspect-square overflow-hidden rounded-[10px] bg-white/[.06] shadow-[0_10px_24px_rgba(0,0,0,.35)]"><Thumb src={s.artwork} hires={360} /></div>
                <div className="mt-2 truncate text-[14px] font-semibold">{s.title}</div>
                <div className="truncate text-[12.5px] text-white/55">{s.artist} · {s.plays} {s.plays === 1 ? 'play' : 'plays'}</div>
              </button>
            ))}
          </div>
        </section>
      )}

      {st.artists.length > 0 && (
        <section aria-label="Your top artists">
          <h2 className="mb-3 text-[22px] font-bold tracking-tight">Your top artists</h2>
          <div className="no-scrollbar -mx-4 flex snap-x gap-4 overflow-x-auto px-4 pb-1" style={{ scrollPaddingInline: 16 }}>
            {st.artists.slice(0, 10).map((a) => (
              <button key={a.name} onClick={() => openArtist({ name: a.name })} className="tap w-[120px] shrink-0 snap-start text-center">
                <div className="aspect-square overflow-hidden rounded-full bg-white/[.06] shadow-[0_10px_24px_rgba(0,0,0,.35)]"><Thumb src={a.artwork} round hires={300} /></div>
                <div className="mt-2 truncate text-[14px] font-semibold">{a.name}</div>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}
