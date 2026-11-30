import type { Item, RpcMap } from '@shared/types'
import { useRpc } from '@/lib/useRpc'
import { Shelves } from '@/components/Shelves'
import { ShelfSkeleton } from '@/components/Skeleton'
import { isAndroid } from '@/lib/platform'

type ShelfMethod = 'search' | 'home' | 'library' | 'playlist'

/** `only`: show just the shelves whose heading mentions it (search filters: Songs, Albums, Artists, Playlists, Videos) */
export function ShelfView<K extends ShelfMethod>({ method, args, onOpen, empty, only }:
  { method: K; args: RpcMap[K]['args']; onOpen: (it: Item) => void; empty?: string; only?: string }) {
  const { data, error, loading } = useRpc(method, args)
  if (loading && !data) return isAndroid ? <ShelfSkeleton /> : <p className="text-mute">Loading…</p>
  if (error) return <p className="rounded-xl bg-hover p-4 text-[14px]">Couldn’t load this: {error}</p>
  if (!data?.length) return <p className="text-mute">{empty ?? 'Nothing here yet.'}</p>
  if (only) {
    const word = only.toLowerCase().replace(/s$/, '')
    const kinds: Record<string, string> = { song: 'song', album: 'album', artist: 'artist', playlist: 'playlist', video: 'video' }
    const shelves = data.filter((s) => s.title.toLowerCase().includes(word))
    // no shelf with that heading: fall back to items of that kind from any shelf
    const picked = shelves.length ? shelves : [{ ...data[0], title: only, items: data.flatMap((s) => s.items).filter((i) => i.kind === kinds[word]) }].filter((s) => s.items.length)
    if (!picked.length) return <p className="text-mute">No {only.toLowerCase()} for this search.</p>
    return <Shelves key={only} shelves={picked} onOpen={onOpen} />
  }
  return <Shelves shelves={data} onOpen={onOpen} />
}
