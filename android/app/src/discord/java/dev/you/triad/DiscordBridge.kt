package dev.you.triad

import android.app.Activity
import android.os.Handler
import android.os.Looper
import android.util.Log

/**
 * "Listening to …" on your Discord profile, through Discord's official Social SDK (C++, in libtriad_discord.so).
 * Needs the Discord app installed and signed in on the phone; nothing else to log in to.
 * This file is only built when the SDK is present (see app/build.gradle.kts); otherwise a do-nothing version is used.
 */
object DiscordBridge {
    const val available = true
    private const val APP_ID = 1573862688478597150L          // Triad's Discord application (same as desktop)
    private val main = Handler(Looper.getMainLooper())
    private var ready = false
    private var enabled = true
    private var last: NowPlaying? = null
    private var shownKey = ""

    private val tick = object : Runnable {
        override fun run() {
            if (ready) try { nativeTick() } catch (e: Throwable) { }
            main.postDelayed(this, 500)
        }
    }

    fun attach(activity: Activity) {
        if (ready) return
        try {
            System.loadLibrary("triad_discord")
            com.discord.socialsdk.DiscordSocialSdkInit.setEngineActivity(activity)
            nativeInit(APP_ID)
            ready = true
            main.removeCallbacks(tick)
            main.post(tick)
            last?.let { update(it) }
        } catch (e: Throwable) {
            Log.w("Triad", "Discord status unavailable: ${e.message}")
        }
    }

    fun setEnabled(on: Boolean) {
        if (enabled == on) return
        enabled = on
        if (!on) clear() else last?.let { update(it) }
    }

    /** called with every now-playing change; only talks to Discord when the song, play/pause or position really changed */
    fun update(np: NowPlaying) {
        last = np
        if (!ready || !enabled) return
        if (np.videoId.isEmpty() || np.title.isEmpty() || np.paused) { clear(); return }
        val now = System.currentTimeMillis()
        val start = now - (np.position * 1000 / np.speed).toLong()
        val end = if (np.duration > 0) start + (np.duration * 1000 / np.speed).toLong() else 0L
        val key = "${np.videoId}|${np.title}|${start / 4000}"
        if (key == shownKey) return
        shownKey = key
        try { nativeUpdate(np.title, np.artist, np.album, np.artwork, start, end) } catch (e: Throwable) { Log.w("Triad", "Discord update failed: ${e.message}") }
    }

    private fun clear() {
        if (shownKey.isEmpty()) return
        shownKey = ""
        if (ready) try { nativeClear() } catch (e: Throwable) { }
    }

    @JvmStatic private external fun nativeInit(appId: Long)
    @JvmStatic private external fun nativeUpdate(title: String, artist: String, album: String, artwork: String, startMs: Long, endMs: Long)
    @JvmStatic private external fun nativeClear()
    @JvmStatic private external fun nativeTick()
}
