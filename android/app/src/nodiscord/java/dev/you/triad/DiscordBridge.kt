package dev.you.triad

import android.app.Activity

/** Built when Discord's SDK isn't part of the build: Discord status is simply not offered. */
object DiscordBridge {
    const val available = false
    fun attach(activity: Activity) {}
    fun setEnabled(on: Boolean) {}
    fun update(np: NowPlaying) {}
}
