/**
 * Keep YouTube Music playing when the app is in the background or the screen is off: the page is told it is always visible,
 * and never hears that it was hidden. (The music itself is allowed to continue by Android's media notification / service.)
 */
if (location.hostname === 'music.youtube.com' && window.top === window) {
  const def = (key: string, value: unknown) => {
    try { Object.defineProperty(document, key, { get: () => value, configurable: true }) } catch { /* ignore */ }
  }
  def('hidden', false)
  def('webkitHidden', false)
  def('visibilityState', 'visible')
  def('webkitVisibilityState', 'visible')
  try { document.hasFocus = () => true } catch { /* ignore */ }
  const swallow = (e: Event) => e.stopImmediatePropagation()
  for (const ev of ['visibilitychange', 'webkitvisibilitychange']) {
    window.addEventListener(ev, swallow, true)
    document.addEventListener(ev, swallow, true)
  }
}
