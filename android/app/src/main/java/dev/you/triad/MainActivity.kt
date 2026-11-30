package dev.you.triad

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.graphics.Color
import android.media.AudioManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.util.Log
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.JsPromptResult
import android.webkit.JsResult
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.util.concurrent.Executors

/**
 * The whole app is one screen holding two WebViews, like the desktop app's two windows:
 *  - `engine`: music.youtube.com, hidden behind the UI. It plays the music; an injected script (assets/engine.js, the desktop
 *    engine code) reads and drives the player.
 *  - `ui`: Triad's own interface (assets/ui, the desktop React app with a phone layout). Its page also runs the
 *    "main process" logic (android/web/host.ts).
 * Kotlin only relays messages between the two pages and provides what web pages can't do: notification + lock screen controls,
 * background playback, Google sign-in, file picking and requests without browser limits.
 */
class MainActivity : Activity() {
    companion object {
        private const val TAG = "Triad"
        const val ASSET_HOST = "appassets.androidplatform.net"
        private const val UI_URL = "https://$ASSET_HOST/ui/android.html"
        const val YTM_URL = "https://music.youtube.com/"
        private const val LOGIN_URL = "https://accounts.google.com/ServiceLogin?ltmpl=music&service=youtube&passive=true" +
            "&continue=https%3A%2F%2Fwww.youtube.com%2Fsignin%3Faction_handle_signin%3Dtrue%26next%3Dhttps%253A%252F%252Fmusic.youtube.com%252F"
        private const val REQ_COOKIES = 41
        private const val REQ_NOTIFY = 42
        const val EXTRA_AUTOPLAY = "dev.you.triad.AUTOPLAY"          // opened from the widget's play button: start the music
        private val ENGINE_HOSTS = Regex("""(^|\.)(youtube\.com|google\.[a-z.]+|gstatic\.com|googleusercontent\.com|ggpht\.com|ytimg\.com|googlevideo\.com|youtube-nocookie\.com)$""")
    }

    private val main = Handler(Looper.getMainLooper())
    private val io = Executors.newCachedThreadPool()
    private lateinit var root: FrameLayout
    private lateinit var engine: WebView
    private lateinit var ui: WebView
    private var engineScript = ""
    private var docStartScript = false
    private var login: View? = null
    private var loginWeb: WebView? = null
    private var cookieRequest = 0
    private var destroyed = false
    private var engineFailed = false                     // the player page couldn't load (offline, network hiccup)
    private var retryIn = 3000L
    private var netCallback: ConnectivityManager.NetworkCallback? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Hub.activity = this
        val debuggable = (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
        WebView.setWebContentsDebuggingEnabled(debuggable)

        edgeToEdge()
        volumeControlStream = AudioManager.STREAM_MUSIC          // volume buttons always change the music volume
        root = FrameLayout(this)
        root.setBackgroundColor(Color.BLACK)
        engineScript = "(function(){if(window.__triadEngineBoot)return;window.__triadEngineBoot=true;\n" +
            assets.open("engine.js").bufferedReader().use { it.readText() } + "\n})();"
        engine = makeEngine()
        ui = makeUi()
        // The YouTube Music page is laid out like on a computer (its desktop layout is what the engine script understands),
        // so give it a desktop-sized surface. It sits behind the UI and is never seen.
        val d = resources.displayMetrics.density
        root.addView(engine, FrameLayout.LayoutParams((1280 * d).toInt(), (800 * d).toInt()))
        root.addView(ui, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        setContentView(root)
        applyInsets()

        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(engine, true)
        ui.loadUrl(if (intent?.getBooleanExtra(EXTRA_AUTOPLAY, false) == true) "$UI_URL?autoplay=1" else UI_URL)
        engine.loadUrl(YTM_URL)

        DiscordBridge.attach(this)                        // Discord status (when this build includes Discord's SDK)
        watchNetwork()

        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), REQ_NOTIFY)
        }
    }

    /* ------------------------------------------------------------------ layout ------------------------------------------------------------------ */

    /** draw behind the status and navigation bars on every Android version (Android 15 does this anyway), then pad for them ourselves */
    @Suppress("DEPRECATION")
    private fun edgeToEdge() {
        window.statusBarColor = Color.TRANSPARENT
        window.navigationBarColor = Color.TRANSPARENT
        if (Build.VERSION.SDK_INT >= 29) window.isNavigationBarContrastEnforced = false
        if (Build.VERSION.SDK_INT >= 28) {             // use the space beside the camera too
            val a = window.attributes
            a.layoutInDisplayCutoutMode = if (Build.VERSION.SDK_INT >= 30) WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                else WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            window.attributes = a
        }
        if (Build.VERSION.SDK_INT >= 30) window.setDecorFitsSystemWindows(false)
        else window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_LAYOUT_STABLE or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
    }

    /**
     * The app draws behind the status bar, camera cut-out and navigation bar (no black band at the top). The page gets the size of
     * those areas as CSS variables (--sat/--sar/--sab/--sal) and keeps its buttons clear of them; the keyboard pushes the page up.
     */
    private var safe = intArrayOf(0, 0, 0, 0)            // top, right, bottom, left in pixels
    private fun applyInsets() {
        root.setOnApplyWindowInsetsListener { v, insets ->
            var keyboard = 0
            if (Build.VERSION.SDK_INT >= 30) {
                val s = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
                val ime = insets.getInsets(WindowInsets.Type.ime())
                safe = intArrayOf(s.top, s.right, s.bottom, s.left)
                if (ime.bottom > s.bottom) { keyboard = ime.bottom; safe[2] = 0 }
            } else {
                @Suppress("DEPRECATION")
                safe = intArrayOf(insets.systemWindowInsetTop, insets.systemWindowInsetRight, insets.systemWindowInsetBottom, insets.systemWindowInsetLeft)
            }
            v.setPadding(0, 0, 0, keyboard)
            login?.setPadding(safe[3], safe[0], safe[1], safe[2])
            sendInsets()
            insets
        }
        root.requestApplyInsets()
    }
    private fun sendInsets() {
        val d = resources.displayMetrics.density
        val css = safe.map { Math.round(it / d) }
        callUi("window.__triadNative&&window.__triadNative.insets(${css[0]},${css[1]},${css[2]},${css[3]})")
    }

    /* ------------------------------------------------------------------ the two pages ------------------------------------------------------------------ */

    @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
    private fun makeUi(): WebView {
        val w = WebView(this)
        w.setBackgroundColor(Color.BLACK)
        w.overScrollMode = View.OVER_SCROLL_NEVER
        val s = w.settings
        s.javaScriptEnabled = true
        s.domStorageEnabled = true
        s.mediaPlaybackRequiresUserGesture = false
        s.allowFileAccess = false
        s.allowContentAccess = false
        s.setSupportZoom(false)
        s.textZoom = 100
        s.userAgentString = s.userAgentString + " TriadAndroid/" + appVersion()
        w.addJavascriptInterface(UiBridge(), "TriadNative")
        w.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                val u = request.url
                return if (u.host == ASSET_HOST) Assets.serve(this@MainActivity, u.path ?: "") else null
            }
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                request.url.host != ASSET_HOST                       // the UI never navigates away; links go through openExternal
            override fun onPageFinished(view: WebView, url: String?) { sendInsets() }
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean = rendererGone("ui")
        }
        w.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(m: ConsoleMessage): Boolean {
                Log.d(TAG, "[ui] ${m.message()} (${m.sourceId()}:${m.lineNumber()})"); return true
            }
        }
        if (Build.VERSION.SDK_INT >= 26) w.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
        return w
    }

    @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
    private fun makeEngine(): WebView {
        val w = WebView(this)
        w.setBackgroundColor(Color.BLACK)
        val s = w.settings
        s.javaScriptEnabled = true
        s.domStorageEnabled = true
        s.mediaPlaybackRequiresUserGesture = false        // songs start without a tap on the hidden page
        s.allowFileAccess = false
        s.allowContentAccess = false
        s.setSupportMultipleWindows(false)
        s.userAgentString = desktopUserAgent(WebSettings.getDefaultUserAgent(this))
        w.addJavascriptInterface(EngineBridge(), "TriadEngine")
        docStartScript = WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
        if (docStartScript) {
            WebViewCompat.addDocumentStartJavaScript(w, engineScript, setOf("https://music.youtube.com"))
        }
        w.webViewClient = object : WebViewClient() {
            override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                // older WebView without document-start scripts: inject as early as we can (the page itself reports when it's ready)
                if (!docStartScript && Uri.parse(url ?: "").host == "music.youtube.com") view.evaluateJavascript(engineScript, null)
            }
            override fun onPageFinished(view: WebView, url: String?) {
                if (!docStartScript && Uri.parse(url ?: "").host == "music.youtube.com") view.evaluateJavascript(engineScript, null)
                if (!engineFailed) retryIn = 3000L
            }
            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) { Log.w(TAG, "player page failed to load: ${error.description}"); engineLoadFailed() }
            }
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val u = request.url
                return !(u.scheme == "https" && ENGINE_HOSTS.containsMatchIn(u.host ?: ""))      // stay on YouTube / Google
            }
            /** ad and tracking requests get an empty answer (desktop uses a full ad-blocking engine for this) */
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                if (AdFilter.blocked(request.url)) AdFilter.empty() else null
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean = rendererGone("engine")
        }
        w.webChromeClient = object : WebChromeClient() {
            // YouTube Music asks "Leave site?" while music plays; always allow moving on to the next song
            override fun onJsBeforeUnload(view: WebView, url: String?, message: String?, result: JsResult): Boolean { result.confirm(); return true }
            override fun onJsAlert(view: WebView, url: String?, message: String?, result: JsResult): Boolean { result.confirm(); return true }
            override fun onJsConfirm(view: WebView, url: String?, message: String?, result: JsResult): Boolean { result.confirm(); return true }
            override fun onJsPrompt(view: WebView, url: String?, message: String?, defaultValue: String?, result: JsPromptResult): Boolean { result.cancel(); return true }
            override fun onConsoleMessage(m: ConsoleMessage): Boolean {
                if (m.message().startsWith("[triad]") || m.message().startsWith("[bridge]")) Log.d(TAG, "[engine] ${m.message()}")
                return true
            }
        }
        if (Build.VERSION.SDK_INT >= 26) w.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
        return w
    }

    /** No connection when the player page loaded (or it dropped mid-load): try again as soon as the network is back, and every so often. */
    private fun engineLoadFailed() {
        if (destroyed) return
        engineFailed = true
        main.removeCallbacks(retryEngine)
        main.postDelayed(retryEngine, retryIn)
        retryIn = (retryIn * 2).coerceAtMost(30_000L)
    }
    private val retryEngine = Runnable {
        if (!destroyed && engineFailed) { engineFailed = false; Log.i(TAG, "reloading the player page"); engine.loadUrl(YTM_URL) }
    }
    private fun watchNetwork() {
        val cm = getSystemService(ConnectivityManager::class.java) ?: return
        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                main.post { if (engineFailed) { retryIn = 3000L; main.removeCallbacks(retryEngine); retryEngine.run() } }
            }
        }
        try { cm.registerDefaultNetworkCallback(cb); netCallback = cb } catch (e: Exception) { Log.w(TAG, "can't watch the network: ${e.message}") }
    }

    /** The phone's WebView user agent, made to look like desktop Chrome on Windows (same Chrome version). */
    private fun desktopUserAgent(phone: String): String {
        val ver = Regex("""Chrome/([\d.]+)""").find(phone)?.groupValues?.get(1) ?: "131.0.0.0"
        return "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/$ver Safari/537.36"
    }

    /** A page's renderer crashed or was killed to save memory: start the screen over instead of letting the app crash. */
    private fun rendererGone(which: String): Boolean {
        Log.w(TAG, "$which renderer gone; restarting the screen")
        main.post { if (!destroyed) recreate() }
        return true
    }

    private fun callUi(js: String) {
        if (Looper.myLooper() == Looper.getMainLooper()) { if (!destroyed) ui.evaluateJavascript(js, null) }
        else main.post { if (!destroyed) ui.evaluateJavascript(js, null) }
    }
    private fun q(s: String?) = JSONObject.quote(s ?: "")
    private fun appVersion(): String = try { packageManager.getPackageInfo(packageName, 0).versionName ?: "0.0.0" } catch (e: Exception) { "0.0.0" }

    /** notification / lock screen / headphone buttons → the UI page (which forwards them to the player) */
    fun media(action: String, arg: Double) {
        callUi("window.__triadNative&&window.__triadNative.media(${q(action)}, $arg)")
    }

    /* ------------------------------------------------------------------ bridges ------------------------------------------------------------------ */

    /** called by the UI page (window.TriadNative). These run on a background thread: hop to the main thread for views. */
    inner class UiBridge {
        @JavascriptInterface fun toEngine(json: String) {
            main.post { if (!destroyed) engine.evaluateJavascript("window.__triadEngine&&window.__triadEngine.receive(${q(json)})", null) }
        }
        @JavascriptInterface fun fetch(id: Int, request: String) {
            io.execute {
                val reply = NativeHttp.request(request)
                callUi("window.__triadNative&&window.__triadNative.settle($id, ${q(reply)})")
            }
        }
        @JavascriptInterface fun state(json: String) {
            val np = NowPlaying.parse(json) ?: return
            main.post { PlaybackService.update(this@MainActivity, np); DiscordBridge.update(np) }
        }
        @JavascriptInterface fun showLogin() { main.post { openLogin() } }
        @JavascriptInterface fun signOut() { main.post { doSignOut() } }
        @JavascriptInterface fun importCookies(id: Int) { main.post { pickCookies(id) } }
        @JavascriptInterface fun openExternal(url: String) {
            main.post {
                val u = Uri.parse(url)
                if (u.scheme == "https") try { startActivity(Intent(Intent.ACTION_VIEW, u)) } catch (e: ActivityNotFoundException) { Log.w(TAG, "no browser for $url") }
            }
        }
        @JavascriptInterface fun setStatusBar(light: Boolean) { /* the bars stay dark: the app draws its own background behind them */ }
        @JavascriptInterface fun log(msg: String) { Log.d(TAG, msg) }
        @JavascriptInterface fun discordAvailable(): Boolean = DiscordBridge.available
        @JavascriptInterface fun setDiscord(on: Boolean) { main.post { DiscordBridge.setEnabled(on) } }
        @JavascriptInterface fun appVersion(): String = this@MainActivity.appVersion()
        /** Android's share sheet: send a song to a friend in any app */
        @JavascriptInterface fun share(title: String, url: String) {
            main.post {
                val send = Intent(Intent.ACTION_SEND).setType("text/plain")
                    .putExtra(Intent.EXTRA_TEXT, "$title\n$url").putExtra(Intent.EXTRA_SUBJECT, title)
                try { startActivity(Intent.createChooser(send, "Share song")) } catch (e: Exception) { Log.w(TAG, "share failed: ${e.message}") }
            }
        }
        @JavascriptInterface fun batteryOk(): Boolean = this@MainActivity.batteryOk()
        @JavascriptInterface fun fixBattery() { main.post { askBattery() } }
        @JavascriptInterface fun installUpdate(url: String) { main.post { this@MainActivity.installUpdate(url) } }
        /** a small vibration for taps that matter (play, skip, like, long press); follows the phone's touch-vibration setting */
        @JavascriptInterface fun haptic(kind: String) {
            main.post {
                if (destroyed) return@post
                val c = when (kind) {
                    "long" -> HapticFeedbackConstants.LONG_PRESS
                    "tick" -> HapticFeedbackConstants.CLOCK_TICK
                    "confirm" -> if (Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.VIRTUAL_KEY
                    else -> HapticFeedbackConstants.KEYBOARD_TAP
                }
                ui.performHapticFeedback(c)
            }
        }
    }

    /** called by the hidden YouTube Music page (window.TriadEngine) */
    inner class EngineBridge {
        @JavascriptInterface fun post(json: String) {
            main.post {
                if (!destroyed && Uri.parse(engine.url ?: "").host == "music.youtube.com")
                    ui.evaluateJavascript("window.__triadNative&&window.__triadNative.fromEngine(${q(json)})", null)
            }
        }
        /** run a snippet in the page (the page's security policy blocks eval) and hand the result back */
        @JavascriptInterface fun exec(id: Int, code: String) {
            main.post {
                if (destroyed || Uri.parse(engine.url ?: "").host != "music.youtube.com") return@post
                engine.evaluateJavascript(code) { result ->
                    if (!destroyed) engine.evaluateJavascript("window.__triadEngine&&window.__triadEngine.execDone($id, ${q(result ?: "null")})", null)
                }
            }
        }
    }

    /* ------------------------------------------------------------------ Google sign-in ------------------------------------------------------------------ */

    @SuppressLint("SetJavaScriptEnabled")
    private fun openLogin() {
        if (login != null) return
        val box = LinearLayout(this)
        box.orientation = LinearLayout.VERTICAL
        box.setBackgroundColor(Color.BLACK)
        val bar = LinearLayout(this)
        bar.orientation = LinearLayout.HORIZONTAL
        bar.gravity = Gravity.CENTER_VERTICAL
        val pad = (12 * resources.displayMetrics.density).toInt()
        bar.setPadding(pad, pad / 2, pad / 2, pad / 2)
        val title = TextView(this)
        title.text = "Sign in to YouTube Music"
        title.setTextColor(Color.WHITE)
        title.textSize = 16f
        bar.addView(title, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        val cancel = Button(this)
        cancel.text = "Cancel"
        cancel.setOnClickListener { closeLogin(false) }
        bar.addView(cancel)
        box.addView(bar, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))

        val w = WebView(this)
        w.settings.javaScriptEnabled = true
        w.settings.domStorageEnabled = true
        w.settings.setSupportMultipleWindows(false)
        CookieManager.getInstance().setAcceptThirdPartyCookies(w, true)
        w.webViewClient = object : WebViewClient() {
            override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                if (Uri.parse(url ?: "").host == "music.youtube.com") main.post { closeLogin(true) }        // signed in: Google sent us back
            }
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val u = request.url
                return !(u.scheme == "https" && ENGINE_HOSTS.containsMatchIn(u.host ?: ""))
            }
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean { main.post { closeLogin(false) }; return true }
        }
        box.addView(w, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        root.addView(box, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        box.setPadding(safe[3], safe[0], safe[1], safe[2])
        login = box
        loginWeb = w
        w.loadUrl(LOGIN_URL)
    }

    private fun closeLogin(ok: Boolean) {
        val box = login ?: return
        login = null
        root.removeView(box)
        val w = loginWeb
        loginWeb = null
        main.post { try { w?.stopLoading(); w?.destroy() } catch (e: Exception) { } }
        if (ok) {
            CookieManager.getInstance().flush()
            engine.loadUrl(YTM_URL)                       // the player picks up the new login
        }
        callUi("window.__triadNative&&window.__triadNative.loginDone($ok)")
    }

    private fun doSignOut() {
        CookieManager.getInstance().removeAllCookies {
            CookieManager.getInstance().flush()
            val ws = WebStorage.getInstance()
            for (o in listOf("https://music.youtube.com", "https://www.youtube.com", "https://accounts.google.com", "https://accounts.youtube.com")) ws.deleteOrigin(o)
            if (!destroyed) engine.loadUrl(YTM_URL)
        }
    }

    /* ------------------------------------------------------------------ cookies.txt sign-in ------------------------------------------------------------------ */

    private fun pickCookies(id: Int) {
        if (cookieRequest != 0) settleCookies(cookieRequest, null)
        cookieRequest = id
        val i = Intent(Intent.ACTION_OPEN_DOCUMENT)
        i.addCategory(Intent.CATEGORY_OPENABLE)
        i.type = "*/*"
        try {
            @Suppress("DEPRECATION")
            startActivityForResult(i, REQ_COOKIES)
        } catch (e: ActivityNotFoundException) {
            settleCookies(id, JSONObject().put("ok", false).put("message", "This phone has no file picker.").toString())
        }
    }

    private fun settleCookies(id: Int, json: String?) {
        if (cookieRequest == id) cookieRequest = 0
        callUi("window.__triadNative&&window.__triadNative.settle($id, ${q(json ?: "null")})")
    }

    @Deprecated("framework Activity result callback")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        @Suppress("DEPRECATION")
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != REQ_COOKIES) return
        val id = cookieRequest
        val uri = data?.data
        if (resultCode != RESULT_OK || uri == null) { settleCookies(id, null); return }
        io.execute {
            val reply = try {
                val text = contentResolver.openInputStream(uri)?.use { s -> s.bufferedReader().readText() } ?: ""
                val n = CookieImport.load(text)
                if (n == 0) JSONObject().put("ok", false).put("message", "That file didn’t contain any Google/YouTube cookies.").toString()
                else JSONObject().put("ok", true).put("count", n).toString()
            } catch (e: Exception) {
                JSONObject().put("ok", false).put("message", "Couldn’t read that file (${e.message}).").toString()
            }
            main.post {
                if (reply.contains("\"ok\":true")) engine.loadUrl(YTM_URL)
                settleCookies(id, reply)
            }
        }
    }

    /* ------------------------------------------------------------------ lifecycle ------------------------------------------------------------------ */

    override fun onNewIntent(intent: Intent?) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (intent?.getBooleanExtra(EXTRA_AUTOPLAY, false) == true) media("play", 0.0)
    }

    /* ------------------------------------------------------------------ battery ------------------------------------------------------------------ */

    /** true when Android won't put Triad to sleep in the background (which stops the music) */
    fun batteryOk(): Boolean = try { getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(packageName) } catch (e: Exception) { true }
    @SuppressLint("BatteryLife")
    fun askBattery() {
        val tries = listOf(
            Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")),
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName"))
        )
        for (i in tries) { try { startActivity(i); return } catch (e: Exception) { } }
    }

    /* ------------------------------------------------------------------ in-app updates ------------------------------------------------------------------ */

    private var updateId = -1L
    /** download the new APK with Android's download manager (progress → the page), then open the installer */
    fun installUpdate(url: String) {
        if (!url.startsWith("https://github.com/") && !url.startsWith("https://objects.githubusercontent.com/")) return updateEvent("error", 0, "Not a Triad download.")
        if (Build.VERSION.SDK_INT >= 26 && !packageManager.canRequestPackageInstalls()) {
            updateEvent("permission", 0, "Allow Triad to install updates, then tap Install again.")
            try { startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName"))) } catch (e: Exception) { }
            return
        }
        val dm = getSystemService(DownloadManager::class.java) ?: return updateEvent("error", 0, "This phone has no download manager.")
        if (updateId >= 0) try { dm.remove(updateId) } catch (e: Exception) { }
        val dir = getExternalFilesDir(android.os.Environment.DIRECTORY_DOWNLOADS)
        java.io.File(dir, "triad-update.apk").delete()
        val req = DownloadManager.Request(Uri.parse(url))
            .setTitle("Triad update")
            .setMimeType("application/vnd.android.package-archive")
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE)
            .setDestinationInExternalFilesDir(this, android.os.Environment.DIRECTORY_DOWNLOADS, "triad-update.apk")
        updateId = try { dm.enqueue(req) } catch (e: Exception) { return updateEvent("error", 0, "Couldn’t start the download (${e.message}).") }
        updateEvent("downloading", 0, null)
        val id = updateId
        val poll = object : Runnable {
            override fun run() {
                if (destroyed || id != updateId) return
                val c = try { dm.query(DownloadManager.Query().setFilterById(id)) } catch (e: Exception) { null }
                if (c == null || !c.moveToFirst()) { c?.close(); return updateEvent("error", 0, "The download disappeared.") }
                val status = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS))
                val done = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR))
                val total = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES))
                c.close()
                when (status) {
                    DownloadManager.STATUS_SUCCESSFUL -> {
                        updateEvent("installing", 100, null)
                        val uri = dm.getUriForDownloadedFile(id)
                        val i = Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
                            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                        try { startActivity(i) } catch (e: Exception) { updateEvent("error", 0, "Couldn’t open the installer (${e.message}).") }
                    }
                    DownloadManager.STATUS_FAILED -> updateEvent("error", 0, "The download failed. Check your connection and try again.")
                    else -> {
                        updateEvent("downloading", if (total > 0) (done * 100 / total).toInt() else 0, null)
                        main.postDelayed(this, 500)
                    }
                }
            }
        }
        main.postDelayed(poll, 500)
    }
    private fun updateEvent(state: String, percent: Int, message: String?) {
        callUi("window.__triadNative&&window.__triadNative.updateEvent(${q(state)}, $percent, ${q(message)})")
    }

    @Deprecated("framework back handling; still called on Android 13-15 for apps that don't opt in to predictive back")
    override fun onBackPressed() {
        if (login != null) { closeLogin(false); return }
        ui.evaluateJavascript("!!(window.__triadNative&&window.__triadNative.back())") { handled ->
            if (handled != "true") moveTaskToBack(true)          // keep playing in the background instead of closing
        }
    }

    override fun onDestroy() {
        destroyed = true
        main.removeCallbacks(retryEngine)
        netCallback?.let { try { getSystemService(ConnectivityManager::class.java)?.unregisterNetworkCallback(it) } catch (e: Exception) { } }
        if (Hub.activity === this) Hub.activity = null
        PlayerWidget.stopped(this)                        // its buttons open the app again
        if (isFinishing) PlaybackService.stop(this)
        for (w in listOfNotNull(loginWeb, ui, engine)) {
            try { (w.parent as? ViewGroup)?.removeView(w); w.destroy() } catch (e: Exception) { }
        }
        io.shutdown()
        super.onDestroy()
    }
}
