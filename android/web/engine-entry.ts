/**
 * The script Android injects into the hidden YouTube Music page at the start of every page load.
 * It is the desktop engine (src/preload/engine), unchanged, plus two Android needs:
 *   - the page must always believe it is on screen (the app may be in the background, the screen off);
 *   - it must tell the UI each time a new page is ready, so messages sent during a page change aren't lost.
 */
import './visibility'
import '../../src/preload/engine/index'
import { post } from './electron-engine'

if (location.hostname === 'music.youtube.com' && window.top === window) {
  post({ kind: 'hello', url: location.href })
}
