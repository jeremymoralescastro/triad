# Triad for Android

The Android app is the desktop app's code running in two WebViews, the same way the desktop app runs in two windows:

| Piece | Desktop | Android |
|---|---|---|
| Plays the music | hidden `music.youtube.com` window + `src/preload/engine` | hidden `music.youtube.com` WebView + the same engine code (`android/web/engine-entry.ts`) |
| Interface | `src/renderer` (React) | the same React code with a phone layout (`src/renderer/src/mobile`) |
| "Main process" | `src/main/ipc.ts` (Electron) | `android/web/host.ts`, running inside the UI page |
| OS integration | Electron | Kotlin (`android/app`): notification + lock-screen controls, background playback, Google sign-in, cookies.txt import |

The shared code doesn't change: on Android, `import … from 'electron'` is swapped for small bridges (`android/web/electron-ui.ts`, `electron-engine.ts`).
Desktop builds are not affected by anything in this folder.

## Get the app on your phone

1. Push a tag that starts with `android-v`:
   ```
   git tag android-v0.2.0
   git push origin android-v0.2.0
   ```
2. GitHub Actions ("Android" workflow) builds it and makes a **pre-release** called "Triad for Android 0.2.0" with `Triad-0.2.0-android.apk`.
   It's a pre-release on purpose, so the desktop apps' update checks never pick it up.
3. On the phone, open that release page, download the APK and open it. Allow "install unknown apps" for your browser when Android asks.

You can also run the workflow by hand (Actions → Android → Run workflow); the APK is then attached to the run as an artifact.

### Signing (do this once, before the first release)

Android only installs an update if it's signed with the same key as the installed version. Add two repository secrets
(Settings → Secrets and variables → Actions): `TRIAD_KEYSTORE_B64` (the keystore, base64) and `TRIAD_KEYSTORE_PASSWORD`.
Without them the build still works, but it uses a throwaway key, so every new version needs an uninstall first (which signs you out).

## Signing in

"Sign in with Google" opens Google's own sign-in page inside the app. If Google refuses ("This browser or app may not be secure"),
use **Use a cookies.txt file instead**: on a computer where you're signed in to music.youtube.com, export cookies with a
"Get cookies.txt" browser extension, copy the file to the phone, and pick it.

## Build locally (optional)

Needs Node 22, JDK 17 and the Android SDK (Android Studio installs it).
```
npm install
npm run android:web          # builds the UI page and the player script into android/app/src/main/assets
cd android && ./gradlew assembleDebug
```
The APK is in `android/app/build/outputs/apk/debug/`.

## Not in the Android version yet

SoundCloud, the music-video pane, Discord status and global hotkeys are desktop-only for now.
