package dev.you.triad

import android.app.Activity
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log

/**
 * "Listening to …" on your Discord profile, through Discord's official Social SDK (C++, in libtriad_discord.so).
 * Needs the Discord app installed and signed in on the phone; nothing else to log in to.
 * This file is only built when the SDK is present (see app/build.gradle.kts); otherwise a do-nothing version is used.
 */
object DiscordBridge {
    const val available = true
    private const val APP_ID = 1573862688478597150L          // Triad's Discord application (same as desktop)
    private const val MIN_GAP_MS = 4000L                      // Discord allows about 5 status changes per 20 s
    private val main = Handler(Looper.getMainLooper())
    private var ready = false
    private var enabled = true
    private var last: NowPlaying? = null

    // what Discord currently shows, and the newest status waiting to be sent
    private var shownSong = ""
    private var shownStart = 0L
    private var shownEnd = 0L
    private var shownParty = ""
    private var showing = false
    private var lastSent = 0L
    private var pending: Runnable? = null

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
        if (!on) schedule { clearNow() } else last?.let { update(it) }
    }

    /** called with every now-playing change; only talks to Discord when the song, play/pause or the timeline really changed */
    fun update(np: NowPlaying) {
        last = np
        if (!ready || !enabled) return
        if (np.ad) return                                          // keep showing the song while an ad is skipped
        if (np.videoId.isEmpty() || np.title.isEmpty() || np.paused) {
            if (showing) schedule { clearNow() }
            return
        }
        val now = System.currentTimeMillis()
        val start = now - (np.position * 1000 / np.speed).toLong()
        val end = if (np.duration > 0) start + (np.duration * 1000 / np.speed).toLong() else 0L
        val song = "${np.videoId}|${np.title}|${np.artist}|${np.artwork}"
        val same = showing && song == shownSong && np.party == shownParty &&
            Math.abs(start - shownStart) < 3000 && Math.abs(end - shownEnd) < 3000
        if (same) { pending?.let { main.removeCallbacks(it) }; pending = null; return }
        schedule {
            val cur = last ?: return@schedule
            if (cur.paused || cur.ad || cur.videoId.isEmpty()) return@schedule
            val t = System.currentTimeMillis()
            val s = t - (cur.position * 1000 / cur.speed).toLong()
            val e = if (cur.duration > 0) s + (cur.duration * 1000 / cur.speed).toLong() else 0L
            shownSong = "${cur.videoId}|${cur.title}|${cur.artist}|${cur.artwork}"; shownStart = s; shownEnd = e; shownParty = cur.party; showing = true
            val art = if (cur.artwork.startsWith("https://") && cur.artwork.length <= 256) cur.artwork else ""
            try { nativeUpdate(cur.title, cur.artist, cur.album, art, cur.party, s, e) } catch (x: Throwable) { Log.w("Triad", "Discord update failed: ${x.message}") }
        }
    }

    /** send now if Discord hasn't been told anything for a few seconds, otherwise as soon as it allows (newest status wins) */
    private fun schedule(job: () -> Unit) {
        pending?.let { main.removeCallbacks(it) }
        val r = Runnable { pending = null; lastSent = SystemClock.elapsedRealtime(); job() }
        pending = r
        val wait = (lastSent + MIN_GAP_MS - SystemClock.elapsedRealtime()).coerceAtLeast(0L)
        // a song change right after a skip often settles within a moment: wait a beat so Discord gets the final one
        main.postDelayed(r, maxOf(wait, 600L))
    }

    private fun clearNow() {
        if (!showing) return
        showing = false; shownSong = ""
        if (ready) try { nativeClear() } catch (e: Throwable) { }
    }

    @JvmStatic private external fun nativeInit(appId: Long)
    @JvmStatic private external fun nativeUpdate(title: String, artist: String, album: String, artwork: String, party: String, startMs: Long, endMs: Long)
    @JvmStatic private external fun nativeClear()
    @JvmStatic private external fun nativeTick()
}
