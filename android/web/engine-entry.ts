/**
 * The script Android injects into the hidden YouTube Music page at the start of every page load.
 * It is the desktop engine (src/preload/engine), unchanged, plus what Android needs:
 *   - ads removed from the player's data before YouTube Music's scripts run;
 *   - the Media Session API, which Android's WebView lacks (YouTube Music reports the playing song through it);
 *   - the page must always believe it is on screen (the app may be in the background, the screen off);
 *   - it tells the UI when this page is ready and when it goes away, so messages sent during a page change wait instead of being lost.
 */
import './ads-early'
import './media-session'
import './visibility'
import '../../src/preload/engine/index'
import { post } from './electron-engine'

if (location.hostname === 'music.youtube.com' && window.top === window) {
  const page = Math.random().toString(36).slice(2)
  post({ kind: 'hello', page, url: location.href })
  window.addEventListener('pagehide', () => post({ kind: 'bye', page }), true)
}
