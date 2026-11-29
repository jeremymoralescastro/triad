/**
 * Entry point of the Android app's UI page (src/renderer/android.html). Order matters:
 *   1. the in-page "main process" registers its handlers,
 *   2. the desktop preload builds window.ytm on top of it,
 *   3. then the React app (which reads window.ytm as it loads).
 */
import '../../../android/web/host'
import '../../preload/ui'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { MobileApp } from './mobile/MobileApp'
import { ErrorBoundary } from './mobile/ErrorBoundary'

createRoot(document.getElementById('root')!).render(<StrictMode><ErrorBoundary label="Triad hit a problem." onReset={() => location.reload()}><MobileApp /></ErrorBoundary></StrictMode>)
