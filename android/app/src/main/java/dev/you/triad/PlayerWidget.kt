package dev.you.triad

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Shader
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.widget.RemoteViews
import java.io.File

/**
 * The home screen widget: cover art, song, artist, like / previous / play / next, over a soft wash of the cover's colours.
 * Two sizes: the full card (4×2 and up) and a one-row strip when it's resized short.
 * PlaybackService keeps it up to date; the last song is remembered so the widget isn't blank after a restart.
 */
class PlayerWidget : AppWidgetProvider() {
    companion object {
        private const val TAG = "Triad"
        private const val PREFS = "widget"
        private var shownKey = ""
        private var np: NowPlaying? = null
        private var art: Bitmap? = null                  // rounded cover
        private var wash: Bitmap? = null                 // blurred cover colours for the background
        private var artSrc: Bitmap? = null

        /** new song / play state / artwork from the player (null artwork = keep what we have for the same song) */
        fun update(ctx: Context, now: NowPlaying, cover: Bitmap?) {
            val c = ctx.applicationContext
            if (now.ad) return                           // keep the song on screen while an ad is skipped
            if (np == null && art != null && c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("videoId", "") != now.videoId) { artSrc = null; art = null; wash = null }
            val songChanged = np?.videoId != now.videoId
            if (cover != null && cover !== artSrc) { artSrc = cover; art = rounded(cover); wash = washOf(cover); saveArt(c, cover) }
            else if (songChanged && cover == null && np != null) { artSrc = null; art = null; wash = null }
            np = now
            val key = "${now.videoId}|${now.title}|${now.artist}|${now.paused}|${now.liked}|${art != null}|${Hub.activity != null}"
            if (key == shownKey) return
            shownKey = key
            if (now.title.isNotEmpty()) c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putString("title", now.title).putString("artist", now.artist).putString("videoId", now.videoId).apply()
            refreshAll(c)
        }

        /** the app closed (or its player stopped): show it paused, with buttons that open the app */
        fun stopped(ctx: Context) {
            np = np?.copy(paused = true)
            shownKey = ""
            refreshAll(ctx.applicationContext)
        }

        fun refreshAll(ctx: Context) {
            try {
                val m = AppWidgetManager.getInstance(ctx)
                val ids = m.getAppWidgetIds(ComponentName(ctx, PlayerWidget::class.java))
                for (id in ids) m.updateAppWidget(id, build(ctx, m.getAppWidgetOptions(id)))
            } catch (e: Exception) { Log.w(TAG, "widget update failed: ${e.message}") }
        }

        private fun build(ctx: Context, options: Bundle?): RemoteViews {
            val minH = options?.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 110) ?: 110
            val small = minH in 1..99
            val v = RemoteViews(ctx.packageName, if (small) R.layout.widget_player_small else R.layout.widget_player)

            val cur = np
            val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val title = cur?.title?.takeIf { it.isNotEmpty() } ?: prefs.getString("title", null)
            val artist = if (cur?.title?.isNotEmpty() == true) cur.artist else prefs.getString("artist", null)
            v.setTextViewText(R.id.w_title, title ?: "Triad")
            v.setTextViewText(R.id.w_artist, if (title == null) "Tap to start listening" else artist ?: "")

            if (art == null && artSrc == null) loadSavedArt(ctx)
            art?.let { v.setImageViewBitmap(R.id.w_art, it) } ?: v.setImageViewResource(R.id.w_art, R.drawable.widget_art_empty)
            wash?.let { v.setImageViewBitmap(R.id.w_wash, it) }
            if (Build.VERSION.SDK_INT >= 31) v.setBoolean(R.id.w_root, "setClipToOutline", true)

            val playing = cur != null && !cur.paused
            v.setImageViewResource(R.id.w_play, if (playing) R.drawable.ic_pause_dark else R.drawable.ic_play_dark)
            v.setContentDescription(R.id.w_play, if (playing) "Pause" else "Play")
            if (!small) {
                val liked = cur?.liked == true
                v.setImageViewResource(R.id.w_like, if (liked) R.drawable.ic_heart_filled else R.drawable.ic_heart)
                v.setContentDescription(R.id.w_like, if (liked) "Unlike" else "Like")
            }

            // with the app open the buttons go straight to the player; with it closed, any tap opens Triad
            val open = openApp(ctx)
            v.setOnClickPendingIntent(R.id.w_root, open)
            v.setOnClickPendingIntent(R.id.w_art, open)
            val live = Hub.activity != null
            fun control(action: String) = if (live) service(ctx, action) else open
            v.setOnClickPendingIntent(R.id.w_play, if (live) service(ctx, PlaybackService.ACTION_TOGGLE) else openApp(ctx, autoplay = true))
            v.setOnClickPendingIntent(R.id.w_next, control(PlaybackService.ACTION_NEXT))
            if (!small) {
                v.setOnClickPendingIntent(R.id.w_prev, control(PlaybackService.ACTION_PREVIOUS))
                v.setOnClickPendingIntent(R.id.w_like, control(PlaybackService.ACTION_LIKE))
            }
            return v
        }

        /** open Triad; from the play button it also starts the music where you left off */
        private fun openApp(ctx: Context, autoplay: Boolean = false): PendingIntent {
            val i = Intent(ctx, MainActivity::class.java)
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            if (autoplay) i.putExtra(MainActivity.EXTRA_AUTOPLAY, true)
            return PendingIntent.getActivity(ctx, if (autoplay) 101 else 100, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        }
        private fun service(ctx: Context, action: String): PendingIntent =
            PendingIntent.getForegroundService(ctx, 200 + action.hashCode() % 1000, Intent(ctx, PlaybackService::class.java).setAction(action),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

        /* ---- pictures ---- */

        /** the cover as a rounded square */
        private fun rounded(src: Bitmap): Bitmap {
            val size = 240
            val sq = Math.min(src.width, src.height)
            val crop = Bitmap.createBitmap(src, (src.width - sq) / 2, (src.height - sq) / 2, sq, sq)
            val scaled = Bitmap.createScaledBitmap(crop, size, size, true)
            val out = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
            val p = Paint(Paint.ANTI_ALIAS_FLAG)
            p.shader = BitmapShader(scaled, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP)
            Canvas(out).drawRoundRect(RectF(0f, 0f, size.toFloat(), size.toFloat()), 34f, 34f, p)
            return out
        }

        /** the cover shrunk to a few pixels and blown back up: a smooth blur of its colours, darkened so white text reads on it */
        private fun washOf(src: Bitmap): Bitmap {
            val w = 360; val h = 160
            val tiny = Bitmap.createScaledBitmap(src, 6, 3, true)
            val soft = Bitmap.createScaledBitmap(Bitmap.createScaledBitmap(tiny, 24, 12, true), w, h, true)
            val out = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
            val c = Canvas(out)
            val p = Paint(Paint.ANTI_ALIAS_FLAG)
            p.shader = BitmapShader(soft, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP)
            val r = if (Build.VERSION.SDK_INT >= 31) 0f else 30f     // Android 12+ rounds the whole widget itself
            val box = RectF(0f, 0f, w.toFloat(), h.toFloat())
            c.drawRoundRect(box, r, r, p)
            val shade = Paint(Paint.ANTI_ALIAS_FLAG)
            shade.color = Color.argb(120, 0, 0, 0)
            c.drawRoundRect(box, r, r, shade)
            return out
        }

        private fun artFile(ctx: Context) = File(ctx.filesDir, "widget_art.png")
        private fun saveArt(ctx: Context, b: Bitmap) {
            Thread {
                try {
                    val s = Bitmap.createScaledBitmap(b, 300, Math.max(1, 300 * b.height / Math.max(1, b.width)), true)
                    artFile(ctx).outputStream().use { s.compress(Bitmap.CompressFormat.PNG, 100, it) }
                } catch (e: Exception) { }
            }.start()
        }
        private fun loadSavedArt(ctx: Context) {
            try {
                val f = artFile(ctx)
                if (!f.exists()) return
                val b = BitmapFactory.decodeFile(f.absolutePath) ?: return
                artSrc = b; art = rounded(b); wash = washOf(b)
            } catch (e: Exception) { }
        }
    }

    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        for (id in appWidgetIds) appWidgetManager.updateAppWidget(id, build(context, appWidgetManager.getAppWidgetOptions(id)))
    }

    override fun onAppWidgetOptionsChanged(context: Context, appWidgetManager: AppWidgetManager, appWidgetId: Int, newOptions: Bundle) {
        appWidgetManager.updateAppWidget(appWidgetId, build(context, newOptions))           // resized: maybe switch between the two layouts
    }
}
