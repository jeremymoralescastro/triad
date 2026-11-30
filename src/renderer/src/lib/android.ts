import { useEffect, useState } from 'react'

/** Things only the Android app can do, called straight on its bridge (nothing happens on desktop). */
type Bridge = { batteryOk?: () => boolean; fixBattery?: () => void }
const bridge = () => (window as unknown as { TriadNative?: Bridge }).TriadNative

/** Is Triad allowed to keep running in the background? (Battery savers, Samsung's especially, otherwise stop the music.) Re-checked when you come back to the app. */
export function useBatteryOk(): boolean {
  const read = () => { try { return bridge()?.batteryOk?.() ?? true } catch { return true } }
  const [ok, setOk] = useState(read)
  useEffect(() => {
    const f = () => { if (document.visibilityState === 'visible') setOk(read()) }
    document.addEventListener('visibilitychange', f); window.addEventListener('focus', f)
    const t = setInterval(f, 4000)
    return () => { document.removeEventListener('visibilitychange', f); window.removeEventListener('focus', f); clearInterval(t) }
  }, [])
  return ok
}
export function fixBattery() { try { bridge()?.fixBattery?.() } catch { /* ignore */ } }
