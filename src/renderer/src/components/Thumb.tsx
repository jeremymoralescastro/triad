import { useEffect, useState } from 'react'
import { hiRes } from '@/lib/art'

/** Normalise odd thumbnail URLs (protocol-relative, http, missing size suffix). */
export const fixUrl = (u?: string | null) => (!u ? '' : u.startsWith('//') ? 'https:' + u : u.replace(/^http:\/\//, 'https://'))

/**
 * Cover image that never shows the browser's broken-image icon: no referrer (some Google CDNs reject
 * app referrers), one retry, then a soft gradient placeholder.
 */
export function Thumb({ src, className = '', round = false, hires }: { src?: string | null; className?: string; round?: boolean; hires?: number }) {
  const [tries, setTries] = useState(0)
  const url = fixUrl(hires && tries === 0 ? hiRes(src, hires) : src)       // hires: try a bigger version first, then the original
  useEffect(() => setTries(0), [src])
  if (!url || tries >= 2)
    return <span className={`block size-full bg-gradient-to-br from-accent/40 to-brand/70 ${round ? 'rounded-full' : ''}`} />
  return (
    <img key={tries} src={url} alt="" draggable={false} loading="lazy"
      referrerPolicy="no-referrer" onError={() => setTries((n) => n + 1)} className={`size-full object-cover ${className}`} />
  )
}
