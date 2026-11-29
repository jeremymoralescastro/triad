/** True inside the Android app (its page marks <html class="android">; its WebView also adds "TriadAndroid" to the user agent). */
export const isAndroid = typeof document !== 'undefined' &&
  (document.documentElement.classList.contains('android') || /TriadAndroid/.test(navigator.userAgent))
