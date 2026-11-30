/** A small vibration on the phone for taps that matter (Android app only; follows the phone's touch-vibration setting). Desktop: nothing. */
export type Haptic = 'light' | 'tick' | 'confirm' | 'long'
export function haptic(kind: Haptic = 'light') {
  try { (window as unknown as { TriadNative?: { haptic?: (k: string) => void } }).TriadNative?.haptic?.(kind) } catch { /* ignore */ }
}
