/**
 * Ads, handled before YouTube Music's own scripts run (on desktop a full ad-blocking engine does this; the phone app has only
 * this and Kotlin's request filter). Same idea as src/preload/engine/ads.ts: remove the ad slots from the player's data,
 * so no ad break is scheduled and the song isn't interrupted.
 */
;(window as unknown as { __triadAndroid?: boolean }).__triadAndroid = true

if (location.hostname === 'music.youtube.com' && window.top === window) {
  const AD_KEYS = ['adPlacements', 'playerAds', 'adSlots', 'adBreakHeartbeatParams', 'adBreakParams']
  const prune = (o: any) => { if (o && typeof o === 'object') for (const k of AD_KEYS) if (k in o) delete o[k]; return o }
  const prunePlayer = (r: any) => { try { if (r && (r.playerResponse || r.streamingData || r.adPlacements || r.playerAds)) { prune(r); prune(r.playerResponse) } } catch { /* ignore */ } return r }

  const parse = JSON.parse
  JSON.parse = function (this: unknown, ...a: Parameters<typeof JSON.parse>) { return prunePlayer(parse.apply(this, a)) } as typeof JSON.parse

  const f = window.fetch
  window.fetch = async function (this: unknown, ...a: Parameters<typeof fetch>) {
    const res = await f.apply(this, a)
    try {
      const u = typeof a[0] === 'string' ? a[0] : a[0] instanceof URL ? a[0].href : (a[0] as Request)?.url
      if (u && u.includes('/youtubei/v1/player')) {
        const j = prunePlayer(await res.clone().json())
        return new Response(JSON.stringify(j), { status: res.status, statusText: res.statusText, headers: res.headers })
      }
    } catch { /* ignore */ }
    return res
  } as typeof fetch

  // the first song of a page load comes embedded in the page, not fetched
  for (const key of ['ytInitialPlayerResponse', 'playerResponse']) {
    let value: unknown
    try {
      Object.defineProperty(window, key, { configurable: true, get: () => value, set: (v) => { value = prunePlayer(v) } })
    } catch { /* ignore */ }
  }
}
