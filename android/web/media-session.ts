/**
 * Android's WebView has no Media Session API (navigator.mediaSession / MediaMetadata). YouTube Music reports the playing song
 * through it, and the engine reads the song from there, so without it the app never learns what's playing.
 * This stand-in, installed before YouTube Music's own scripts, lets the page fill it in as it does in a browser.
 */
if (location.hostname === 'music.youtube.com' && window.top === window) {
  const w = window as unknown as Record<string, unknown>
  if (typeof w.MediaMetadata !== 'function') {
    w.MediaMetadata = class MediaMetadata {
      title = ''; artist = ''; album = ''
      artwork: { src: string; sizes?: string; type?: string }[] = []
      constructor(init?: { title?: string; artist?: string; album?: string; artwork?: { src: string; sizes?: string; type?: string }[] }) {
        if (!init) return
        this.title = String(init.title ?? ''); this.artist = String(init.artist ?? ''); this.album = String(init.album ?? '')
        this.artwork = Array.isArray(init.artwork) ? init.artwork.map((a) => ({ ...a })) : []
      }
    }
  }
  if (!('mediaSession' in navigator) || !navigator.mediaSession) {
    const session = {
      metadata: null as unknown,
      playbackState: 'none',
      setActionHandler() { /* the app has its own notification controls */ },
      setPositionState() {},
      setMicrophoneActive() {},
      setCameraActive() {}
    }
    try { Object.defineProperty(Navigator.prototype, 'mediaSession', { get: () => session, configurable: true }) }
    catch { try { Object.defineProperty(navigator, 'mediaSession', { value: session, configurable: true }) } catch { /* ignore */ } }
  }
}
