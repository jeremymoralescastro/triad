package dev.you.triad

import android.content.Context
import android.util.Log
import android.webkit.CookieManager
import android.webkit.WebResourceResponse
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL

/** Lets the media notification reach the screen (and the screen reach the notification). */
object Hub {
    @Volatile var activity: MainActivity? = null
    fun media(action: String, arg: Double = 0.0) { activity?.media(action, arg) }
}

/** What the notification / lock screen shows. Sent by the UI page (android/web/host.ts → pushNative). */
data class NowPlaying(
    val videoId: String, val title: String, val artist: String, val album: String, val artwork: String,
    val paused: Boolean, val position: Double, val duration: Double, val speed: Double, val liked: Boolean,
    val ad: Boolean = false, val party: String = ""
) {
    companion object {
        fun parse(json: String): NowPlaying? = try {
            val o = JSONObject(json)
            NowPlaying(
                o.optString("videoId"), o.optString("title"), o.optString("artist"), o.optString("album"), o.optString("artwork"),
                o.optBoolean("paused", true), o.optDouble("position", 0.0).let { if (it.isNaN()) 0.0 else it },
                o.optDouble("duration", 0.0).let { if (it.isNaN()) 0.0 else it }, o.optDouble("speed", 1.0).let { if (it.isNaN() || it <= 0) 1.0 else it },
                o.optBoolean("liked", false), o.optBoolean("ad", false), o.optString("party")
            )
        } catch (e: Exception) { null }
    }
}

/** Serves the UI page from the app's assets at https://appassets.androidplatform.net/ui/… (a real https origin, so storage and modules work). */
object Assets {
    private val types = mapOf(
        "html" to "text/html", "js" to "text/javascript", "mjs" to "text/javascript", "css" to "text/css", "json" to "application/json",
        "svg" to "image/svg+xml", "png" to "image/png", "jpg" to "image/jpeg", "webp" to "image/webp", "ico" to "image/x-icon",
        "woff2" to "font/woff2", "woff" to "font/woff", "ttf" to "font/ttf", "map" to "application/json"
    )
    fun serve(ctx: Context, rawPath: String): WebResourceResponse {
        var path = rawPath.trimStart('/')
        if (path == "" || path == "ui" || path == "ui/") path = "ui/android.html"
        if (!path.startsWith("ui/") || path.contains("..")) return notFound()
        return try {
            val stream: InputStream = ctx.assets.open(path)
            val ext = path.substringAfterLast('.', "").lowercase()
            val mime = types[ext] ?: "application/octet-stream"
            val text = mime.startsWith("text/") || mime == "application/json" || mime == "image/svg+xml"
            WebResourceResponse(mime, if (text) "utf-8" else null, 200, "OK", mapOf("Cache-Control" to "no-cache"), stream)
        } catch (e: Exception) { notFound() }
    }
    private fun notFound() = WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), ByteArrayInputStream(ByteArray(0)))
}

/**
 * HTTP for the UI page without the browser's cross-site limits (Genius / LRCLIB lyrics, Anthropic, GitHub update check).
 * In: {"url","method","headers","body"}; out: {"ok","status","body"} or {"ok":false,"status":0,"error"}.
 */
object NativeHttp {
    private const val MAX = 8 * 1024 * 1024
    fun request(json: String): String {
        val out = JSONObject()
        try {
            val req = JSONObject(json)
            val url = URL(req.getString("url"))
            if (url.protocol != "https") throw IllegalArgumentException("only https is allowed")
            val c = url.openConnection() as HttpURLConnection
            c.connectTimeout = 15_000
            c.readTimeout = 30_000
            c.instanceFollowRedirects = true
            val method = req.optString("method", "GET").uppercase()
            c.requestMethod = method
            val headers = req.optJSONObject("headers")
            if (headers != null) for (k in headers.keys()) c.setRequestProperty(k, headers.getString(k))
            val body = if (req.isNull("body")) null else req.optString("body", "")
            if (body != null && method != "GET" && method != "HEAD") {
                c.doOutput = true
                c.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            }
            val status = c.responseCode
            val stream = (if (status >= 400) c.errorStream else c.inputStream)
            val text = stream?.use { readCapped(it) } ?: ""
            c.disconnect()
            out.put("ok", status in 200..299).put("status", status).put("body", text)
        } catch (e: Exception) {
            out.put("ok", false).put("status", 0).put("body", "").put("error", e.message ?: e.javaClass.simpleName)
        }
        return out.toString()
    }
    private fun readCapped(s: InputStream): String {
        val buf = ByteArrayOutputStream()
        val chunk = ByteArray(16 * 1024)
        while (buf.size() < MAX) {
            val n = s.read(chunk)
            if (n < 0) break
            buf.write(chunk, 0, n)
        }
        return String(buf.toByteArray(), Charsets.UTF_8)
    }
}

/** Sign in from a Netscape cookies.txt (what the "Get cookies.txt" browser extensions export): Google/YouTube cookies only. */
object CookieImport {
    fun load(text: String): Int {
        val cm = CookieManager.getInstance()
        val now = System.currentTimeMillis() / 1000
        var n = 0
        for (raw in text.lines()) {
            var line = raw.trimEnd('\r')
            var httpOnly = false
            if (line.startsWith("#HttpOnly_")) { httpOnly = true; line = line.removePrefix("#HttpOnly_") }
            else if (line.isBlank() || line.startsWith("#")) continue
            val p = line.split('\t')
            if (p.size < 7) continue
            val domain = p[0].trim()
            val path = p[2].ifBlank { "/" }
            val secure = p[3].equals("TRUE", ignoreCase = true)
            val expires = p[4].toLongOrNull() ?: 0L
            val name = p[5]
            val value = p.subList(6, p.size).joinToString("\t")
            if (name.isEmpty() || !Regex("""(^|\.)(google|youtube)\.""").containsMatchIn("$domain.")) continue
            val host = domain.removePrefix(".")
            val hostOnly = !domain.startsWith(".") || name.startsWith("__Host-")
            val maxAge = if (expires > now) expires - now else 30L * 24 * 3600          // session cookies: keep the login for a month
            val sb = StringBuilder("$name=$value; Path=$path; Max-Age=$maxAge")
            if (!hostOnly) sb.append("; Domain=$domain")
            if (secure || name.startsWith("__Secure-") || name.startsWith("__Host-")) sb.append("; Secure")
            if (httpOnly) sb.append("; HttpOnly")
            try { cm.setCookie("https://$host$path", sb.toString()); n++ } catch (e: Exception) { Log.w("Triad", "cookie $name skipped: ${e.message}") }
        }
        cm.flush()
        return n
    }
}

/** Ad / tracking requests from the hidden YouTube Music page: answered with nothing, so no ad is fetched or shown. */
object AdFilter {
    private val hosts = Regex("""(^|\.)(doubleclick\.net|googlesyndication\.com|googleadservices\.com|googletagservices\.com|googletagmanager\.com|google-analytics\.com|imasdk\.googleapis\.com|adservice\.google\.[a-z.]+)$""")
    private val paths = Regex("""^/(pagead/|api/stats/ads|get_midroll_info|ptracking|youtubei/v1/log_event|generate_204)""")
    fun blocked(u: android.net.Uri): Boolean {
        val host = u.host ?: return false
        if (hosts.containsMatchIn(host)) return true
        return (host.endsWith("youtube.com")) && paths.containsMatchIn(u.path ?: "")
    }
    fun empty() = WebResourceResponse("text/plain", "utf-8", 204, "No Content", emptyMap(), ByteArrayInputStream(ByteArray(0)))
}
