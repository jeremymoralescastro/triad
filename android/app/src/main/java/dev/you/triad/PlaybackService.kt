package dev.you.triad

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.drawable.Icon
import android.media.AudioManager
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Keeps Triad alive and playing while it's in the background, and shows the media notification / lock screen controls.
 * The music itself plays in MainActivity's hidden YouTube Music page; this service only mirrors its state and sends
 * button presses back (through Hub → the UI page → the player).
 */
class PlaybackService : Service() {
    companion object {
        private const val TAG = "Triad"
        private const val CHANNEL = "playback"
        private const val NOTIFICATION_ID = 7
        const val ACTION_TOGGLE = "dev.you.triad.TOGGLE"
        const val ACTION_NEXT = "dev.you.triad.NEXT"
        const val ACTION_PREVIOUS = "dev.you.triad.PREVIOUS"
        const val ACTION_CLOSE = "dev.you.triad.CLOSE"

        @Volatile private var instance: PlaybackService? = null
        @Volatile private var last: NowPlaying? = null

        /** new now-playing info from the UI page. Starts the service the first time something actually plays. */
        fun update(ctx: Context, np: NowPlaying) {
            last = np
            val s = instance
            if (s != null) { s.show(np); return }
            if (np.videoId.isEmpty() || np.paused) return
            try {
                ctx.startForegroundService(Intent(ctx, PlaybackService::class.java))
            } catch (e: Exception) {
                Log.w(TAG, "couldn't start the playback service: ${e.message}")       // e.g. started while in the background; next play retries
            }
        }
        fun stop(ctx: Context) { try { ctx.stopService(Intent(ctx, PlaybackService::class.java)) } catch (e: Exception) { } }
    }

    private val main = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor()
    private lateinit var session: MediaSession
    private var wake: PowerManager.WakeLock? = null
    private var wifi: WifiManager.WifiLock? = null
    private var artUrl = ""
    private var art: Bitmap? = null
    private var shown: NowPlaying? = null
    private var foreground = false

    private val noisy = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) Hub.media("pause")     // headphones unplugged
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        instance = this
        val nm = getSystemService(NotificationManager::class.java)
        val ch = NotificationChannel(CHANNEL, "Playback", NotificationManager.IMPORTANCE_LOW)
        ch.description = "What's playing, with play / pause / skip"
        ch.setShowBadge(false)
        nm.createNotificationChannel(ch)

        session = MediaSession(this, "Triad")
        session.setCallback(object : MediaSession.Callback() {
            override fun onPlay() = Hub.media("play")
            override fun onPause() = Hub.media("pause")
            override fun onStop() = Hub.media("pause")
            override fun onSkipToNext() = Hub.media("next")
            override fun onSkipToPrevious() = Hub.media("previous")
            override fun onSeekTo(pos: Long) = Hub.media("seek", pos / 1000.0)
        })
        val open = packageManager.getLaunchIntentForPackage(packageName)
        if (open != null) session.setSessionActivity(PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
        session.isActive = true

        val pm = getSystemService(PowerManager::class.java)
        wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Triad:playback").apply { setReferenceCounted(false) }
        val wm = applicationContext.getSystemService(WifiManager::class.java)
        @Suppress("DEPRECATION")
        val mode = if (Build.VERSION.SDK_INT >= 29) WifiManager.WIFI_MODE_FULL_LOW_LATENCY else WifiManager.WIFI_MODE_FULL_HIGH_PERF
        wifi = wm?.createWifiLock(mode, "Triad:playback")?.apply { setReferenceCounted(false) }

        val filter = IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(noisy, filter, Context.RECEIVER_NOT_EXPORTED) else registerReceiver(noisy, filter)

        // must go to the foreground right away (within seconds of being started)
        val np = last ?: NowPlaying("", "Triad", "", "", "", true, 0.0, 0.0, 1.0, false)
        goForeground(build(np))
        show(np)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (!foreground) goForeground(build(shown ?: last ?: NowPlaying("", "Triad", "", "", "", true, 0.0, 0.0, 1.0, false)))
        when (intent?.action) {
            ACTION_TOGGLE -> Hub.media("toggle")
            ACTION_NEXT -> Hub.media("next")
            ACTION_PREVIOUS -> Hub.media("previous")
            ACTION_CLOSE -> { Hub.media("pause"); stopSelf() }
        }
        return START_NOT_STICKY
    }

    /** the app was swiped away from recent apps: its screen (and the player in it) is gone, so stop too */
    override fun onTaskRemoved(rootIntent: Intent?) {
        Hub.media("pause")
        stopSelf()
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        instance = null
        try { unregisterReceiver(noisy) } catch (e: Exception) { }
        try { wake?.release() } catch (e: Exception) { }
        try { wifi?.release() } catch (e: Exception) { }
        session.isActive = false
        session.release()
        stopForeground(STOP_FOREGROUND_REMOVE)
        io.shutdownNow()
        super.onDestroy()
    }

    private fun goForeground(n: Notification) {
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIFICATION_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
            else startForeground(NOTIFICATION_ID, n)
            foreground = true
        } catch (e: Exception) {
            Log.w(TAG, "couldn't go to the foreground: ${e.message}")
            stopSelf()
        }
    }

    /** mirror the player: session state + metadata, notification, and keep the phone awake only while music plays */
    fun show(np: NowPlaying) {
        val prev = shown
        shown = np
        val state = PlaybackState.Builder()
            .setActions(PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or
                PlaybackState.ACTION_SKIP_TO_NEXT or PlaybackState.ACTION_SKIP_TO_PREVIOUS or PlaybackState.ACTION_SEEK_TO or PlaybackState.ACTION_STOP)
            .setState(if (np.paused) PlaybackState.STATE_PAUSED else PlaybackState.STATE_PLAYING, (np.position * 1000).toLong(), if (np.paused) 0f else np.speed.toFloat())
            .build()
        session.setPlaybackState(state)
        if (prev == null || prev.videoId != np.videoId || prev.title != np.title || prev.artist != np.artist || prev.duration != np.duration || prev.artwork != np.artwork) {
            if (np.artwork != artUrl) { artUrl = np.artwork; art = null; loadArt(np.artwork) }
            session.setMetadata(metadata(np))
        }
        if (np.paused) { try { wake?.release(); wifi?.release() } catch (e: Exception) { } }
        else { try { wake?.acquire(6 * 60 * 60 * 1000L); wifi?.acquire() } catch (e: Exception) { } }
        val nm = getSystemService(NotificationManager::class.java)
        try { nm.notify(NOTIFICATION_ID, build(np)) } catch (e: Exception) { Log.w(TAG, "notify failed: ${e.message}") }
    }

    private fun metadata(np: NowPlaying): MediaMetadata {
        val b = MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, np.title)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, np.artist)
            .putString(MediaMetadata.METADATA_KEY_ALBUM, np.album)
            .putLong(MediaMetadata.METADATA_KEY_DURATION, (np.duration * 1000).toLong())
        art?.let { b.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, it) }
        return b.build()
    }

    private fun build(np: NowPlaying): Notification {
        fun action(icon: Int, title: String, what: String): Notification.Action {
            val pi = PendingIntent.getService(this, what.hashCode(), Intent(this, PlaybackService::class.java).setAction(what),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            return Notification.Action.Builder(Icon.createWithResource(this, icon), title, pi).build()
        }
        val b = Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_triad)
            .setContentTitle(np.title.ifEmpty { "Triad" })
            .setContentText(np.artist)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setOngoing(true)
            .setCategory(Notification.CATEGORY_TRANSPORT)
            .addAction(action(R.drawable.ic_prev, "Previous", ACTION_PREVIOUS))
            .addAction(if (np.paused) action(R.drawable.ic_play, "Play", ACTION_TOGGLE) else action(R.drawable.ic_pause, "Pause", ACTION_TOGGLE))
            .addAction(action(R.drawable.ic_next, "Next", ACTION_NEXT))
            .addAction(action(R.drawable.ic_close, "Close", ACTION_CLOSE))
            .setStyle(Notification.MediaStyle().setMediaSession(session.sessionToken).setShowActionsInCompactView(0, 1, 2))
        art?.let { b.setLargeIcon(it) }
        val open = packageManager.getLaunchIntentForPackage(packageName)
        if (open != null) b.setContentIntent(PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
        return b.build()
    }

    /** artwork for the notification / lock screen, downloaded off the main thread */
    private fun loadArt(url: String) {
        if (!url.startsWith("https://")) return
        io.execute {
            val bmp = try {
                val c = URL(url).openConnection() as HttpURLConnection
                c.connectTimeout = 10_000; c.readTimeout = 15_000
                val raw = c.inputStream.use { BitmapFactory.decodeStream(it) }
                c.disconnect()
                raw?.let { if (it.width > 512) Bitmap.createScaledBitmap(it, 512, (512f * it.height / it.width).toInt().coerceAtLeast(1), true) else it }
            } catch (e: Exception) { null }
            main.post {
                if (bmp != null && url == artUrl && instance === this) {
                    art = bmp
                    shown?.let { session.setMetadata(metadata(it)); try { getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, build(it)) } catch (e: Exception) { } }
                }
            }
        }
    }
}
