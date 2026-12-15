package com.mosa.music

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.WindowInsetsControllerCompat
import org.json.JSONObject

class MainActivity : AppCompatActivity() {

    private lateinit var rootLayout: FrameLayout
    private lateinit var webView: BackgroundWebView
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var customView: View? = null
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null

    @Volatile
    private var isWebFallbackPlaying = false

    @Volatile
    private var mediaServiceStarted = false

    private val appUrl = "https://mosamusic.my.id/"

    private val notifPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { _ -> }

    private val filePickerLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val callback = filePathCallback ?: return@registerForActivityResult
        filePathCallback = null

        if (result.resultCode != Activity.RESULT_OK || result.data == null) {
            callback.onReceiveValue(null)
            return@registerForActivityResult
        }

        val data = result.data!!
        val uris = mutableListOf<Uri>()
        val clipData = data.clipData
        if (clipData != null) {
            for (i in 0 until clipData.itemCount) {
                clipData.getItemAt(i).uri?.let { uris.add(it) }
            }
        } else {
            data.data?.let { uris.add(it) }
        }
        callback.onReceiveValue(if (uris.isNotEmpty()) uris.toTypedArray() else null)
    }

    private fun startMediaService(intent: Intent, foreground: Boolean) {
        try {
            if (foreground) {
                mediaServiceStarted = true
                ContextCompat.startForegroundService(this@MainActivity, intent)
            } else {
                startService(intent)
            }
        } catch (_: Exception) {}
    }

    inner class AndroidMediaBridge {

        @JavascriptInterface
        fun isNativeAudioAvailable(): Boolean = true

        @JavascriptInterface
        fun getAppVersion(): String {
            return try {
                packageManager.getPackageInfo(packageName, 0).versionName ?: "1.0.10"
            } catch (_: Exception) {
                "1.0.10"
            }
        }

        @JavascriptInterface
        fun getEngineStatus(): String {
            return MediaPlaybackService.getEngineStatusJson()
        }

        @JavascriptInterface
        fun playNativeQueue(
            queueJson: String?,
            startIndex: Int,
            autoPlay: Boolean,
            shuffle: Boolean,
            repeatMode: String?
        ) {
            val payload = queueJson ?: "[]"
            runOnUiThread {
                isWebFallbackPlaying = false
                webView.keepAwakeInBackground = false
                val intent = Intent(this@MainActivity, MediaPlaybackService::class.java).apply {
                    action = MediaPlaybackService.ACTION_PLAY_QUEUE
                    putExtra(MediaPlaybackService.EXTRA_QUEUE_JSON, payload)
                    putExtra(MediaPlaybackService.EXTRA_START_INDEX, startIndex)
                    putExtra(MediaPlaybackService.EXTRA_AUTO_PLAY, autoPlay)
                    putExtra(MediaPlaybackService.EXTRA_SHUFFLE, shuffle)
                    putExtra(MediaPlaybackService.EXTRA_REPEAT_MODE, repeatMode ?: "off")
                }
                startMediaService(intent, foreground = true)
            }
        }

        @JavascriptInterface
        fun nativePlay() {
            runOnUiThread {
                val intent = Intent(this@MainActivity, MediaPlaybackService::class.java).apply {
                    action = MediaPlaybackService.ACTION_NATIVE_PLAY
                }
                startMediaService(intent, foreground = true)
            }
        }

        @JavascriptInterface
        fun nativePause() {
            runOnUiThread {
                val intent = Intent(this@MainActivity, MediaPlaybackService::class.java).apply {
                    action = MediaPlaybackService.ACTION_NATIVE_PAUSE
                }
                startMediaService(intent, foreground = false)
            }
        }

        @JavascriptInterface
        fun nativeSeekTo(seconds: Double) {
            val ms = (seconds * 1000.0).toLong().coerceAtLeast(0L)
            runOnUiThread {
                val intent = Intent(this@MainActivity, MediaPlaybackService::class.java).apply {
                    action = MediaPlaybackService.ACTION_NATIVE_SEEK
                    putExtra(MediaPlaybackService.EXTRA_SEEK_MS, ms)
                }
                startMediaService(intent, foreground = false)
            }
        }

        @JavascriptInterface
        fun nativeStep(delta: Int) {
            runOnUiThread {
                val intent = Intent(this@MainActivity, MediaPlaybackService::class.java).apply {
                    action = MediaPlaybackService.ACTION_NATIVE_STEP
                    putExtra(MediaPlaybackService.EXTRA_STEP_DELTA, delta)
                }
                startMediaService(intent, foreground = true)
            }
        }

        @JavascriptInterface
        fun nativeSetVolume(vol: Float, muted: Boolean) {
            runOnUiThread {
                val intent = Intent(this@MainActivity, MediaPlaybackService::class.java).apply {
                    action = MediaPlaybackService.ACTION_NATIVE_VOLUME
                    putExtra(MediaPlaybackService.EXTRA_VOLUME, vol)
                    putExtra(MediaPlaybackService.EXTRA_MUTED, muted)
                }
                startMediaService(intent, foreground = false)
            }
        }

        @JavascriptInterface
        fun nativeSetModes(shuffle: Boolean, repeatMode: String?) {
            runOnUiThread {
                val intent = Intent(this@MainActivity, MediaPlaybackService::class.java).apply {
                    action = MediaPlaybackService.ACTION_NATIVE_MODES
                    putExtra(MediaPlaybackService.EXTRA_SHUFFLE, shuffle)
                    putExtra(MediaPlaybackService.EXTRA_REPEAT_MODE, repeatMode ?: "off")
                }
                startMediaService(intent, foreground = false)
            }
        }

        @JavascriptInterface
        fun nativeStopForWebView() {
            runOnUiThread {
                val intent = Intent(this@MainActivity, MediaPlaybackService::class.java).apply {
                    action = MediaPlaybackService.ACTION_PAUSE_FOR_WEBVIEW
                }
                startMediaService(intent, foreground = false)
            }
        }

        @JavascriptInterface
        fun syncStateNow() {
            MediaPlaybackService.pushStateToUi()
        }

        @JavascriptInterface
        fun isIgnoringBatteryOptimizations(): Boolean {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            return pm.isIgnoringBatteryOptimizations(packageName)
        }

        @SuppressLint("BatteryLife")
        @JavascriptInterface
        fun requestBatteryExemption() {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return
            runOnUiThread {
                try {
                    val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
                    if (!pm.isIgnoringBatteryOptimizations(packageName)) {
                        val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                            data = Uri.parse("package:$packageName")
                        }
                        startActivity(intent)
                    }
                } catch (_: Exception) {
                    try {
                        startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
                    } catch (_: Exception) {}
                }
            }
        }

        @JavascriptInterface
        fun updatePlayback(
            title: String?,
            artist: String?,
            album: String?,
            artwork: String?,
            playing: Boolean,
            durationSec: Int,
            currentSec: Int
        ) {
            isWebFallbackPlaying = playing
            runOnUiThread {
                webView.keepAwakeInBackground = playing
                val intent = Intent(this@MainActivity, MediaPlaybackService::class.java).apply {
                    action = MediaPlaybackService.ACTION_UPDATE
                    putExtra(MediaPlaybackService.EXTRA_TITLE, title ?: "Mosa Music")
                    putExtra(MediaPlaybackService.EXTRA_ARTIST, artist ?: "Mosa Music")
                    putExtra(MediaPlaybackService.EXTRA_ALBUM, album ?: "Mosa Music")
                    putExtra(MediaPlaybackService.EXTRA_ARTWORK, artwork ?: "")
                    putExtra(MediaPlaybackService.EXTRA_PLAYING, playing)
                    putExtra(MediaPlaybackService.EXTRA_DURATION_MS, (durationSec.coerceAtLeast(0)) * 1000L)
                    putExtra(MediaPlaybackService.EXTRA_POSITION_MS, (currentSec.coerceAtLeast(0)) * 1000L)
                }
                if (playing) {
                    startMediaService(intent, foreground = true)
                } else if (mediaServiceStarted) {
                    startMediaService(intent, foreground = false)
                }
            }
        }

        @JavascriptInterface
        fun stopPlaybackService() {
            isWebFallbackPlaying = false
            runOnUiThread {
                webView.keepAwakeInBackground = false
                val intent = Intent(this@MainActivity, MediaPlaybackService::class.java).apply {
                    action = MediaPlaybackService.ACTION_STOP
                }
                startMediaService(intent, foreground = false)
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        window.statusBarColor = Color.BLACK
        window.navigationBarColor = Color.BLACK
        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }

        requestNotificationPermissionIfNeeded()

        rootLayout = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        webView = BackgroundWebView(this).apply {
            setBackgroundColor(Color.BLACK)
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                mediaPlaybackRequiresUserGesture = false
                allowFileAccess = true
                allowContentAccess = true
                useWideViewPort = true
                loadWithOverviewMode = true
                cacheMode = WebSettings.LOAD_NO_CACHE
            }

            CookieManager.getInstance().setAcceptCookie(true)
            CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)
            addJavascriptInterface(AndroidMediaBridge(), "MosaAndroid")

            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(
                    view: WebView?,
                    request: WebResourceRequest?
                ): Boolean {
                    val uri = request?.url ?: return false
                    val host = uri.host?.lowercase() ?: ""
                    if (host == "mosamusic.my.id" ||
                        host == "www.mosamusic.my.id" ||
                        host.endsWith("youtube.com") ||
                        host.endsWith("youtu.be") ||
                        host.endsWith("googlevideo.com") ||
                        host.endsWith("google.com")
                    ) {
                        return false
                    }
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, uri))
                    } catch (_: Exception) {}
                    return true
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    MediaPlaybackService.pushStateToUi()
                }

                override fun onReceivedError(
                    view: WebView?,
                    request: WebResourceRequest?,
                    error: WebResourceError?
                ) {
                    if (request?.isForMainFrame == true) {
                        view?.loadUrl("file:///android_asset/offline.html")
                    }
                }
            }

            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(
                    webView: WebView?,
                    callback: ValueCallback<Array<Uri>>?,
                    params: FileChooserParams?
                ): Boolean {
                    filePathCallback?.onReceiveValue(null)
                    filePathCallback = callback
                    val accepts = params?.acceptTypes?.joinToString(",")?.lowercase() ?: ""
                    val wantsImage = accepts.contains("image")
                    val intent = Intent(Intent.ACTION_GET_CONTENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = if (wantsImage) "image/*" else "audio/*"
                        if (!wantsImage) {
                            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                        }
                    }
                    val title = if (wantsImage) "Pilih foto sampul playlist" else "Select audio files"
                    return try {
                        filePickerLauncher.launch(Intent.createChooser(intent, title))
                        true
                    } catch (_: Exception) {
                        filePathCallback = null
                        false
                    }
                }

                override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
                    if (customView != null) {
                        callback?.onCustomViewHidden()
                        return
                    }
                    customView = view
                    customViewCallback = callback
                    rootLayout.addView(
                        view,
                        FrameLayout.LayoutParams(
                            FrameLayout.LayoutParams.MATCH_PARENT,
                            FrameLayout.LayoutParams.MATCH_PARENT
                        )
                    )
                    webView.visibility = View.GONE
                }

                override fun onHideCustomView() {
                    customView?.let { rootLayout.removeView(it) }
                    customView = null
                    customViewCallback?.onCustomViewHidden()
                    customViewCallback = null
                    webView.visibility = View.VISIBLE
                }
            }
        }

        rootLayout.addView(webView)
        setContentView(rootLayout)

        attachServiceListeners()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (customView != null) {
                    webView.webChromeClient?.onHideCustomView()
                    return
                }
                webView.evaluateJavascript(
                    "(typeof window.__mosaAndroidHandleBack === 'function' && window.__mosaAndroidHandleBack()) ? 'handled' : 'exit'"
                ) { res ->
                    if (res?.contains("handled") == true) return@evaluateJavascript
                    runOnUiThread {
                        if (webView.canGoBack()) {
                            webView.goBack()
                        } else {
                            // Keep Activity & background music alive rather than finishing!
                            moveTaskToBack(true)
                        }
                    }
                }
            }
        })

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState)
        } else {
            webView.clearCache(true)
            webView.loadUrl(appUrl)
        }
    }

    private fun attachServiceListeners() {
        MediaPlaybackService.webActionListener = { action ->
            val safeAction = when (action) {
                "play", "pause", "toggle", "next", "prev" -> action
                else -> "toggle"
            }
            runOnUiThread {
                webView.evaluateJavascript(
                    "if (typeof window.__mosaAndroidMediaAction === 'function') { window.__mosaAndroidMediaAction('$safeAction'); }",
                    null
                )
            }
        }

        MediaPlaybackService.uiStateListener = { stateJson ->
            val quoted = JSONObject.quote(stateJson)
            runOnUiThread {
                webView.evaluateJavascript(
                    "if (typeof window.__mosaAndroidState === 'function') { window.__mosaAndroidState($quoted); }",
                    null
                )
            }
        }

        MediaPlaybackService.fallbackListener = { videoId ->
            val quoted = JSONObject.quote(videoId)
            runOnUiThread {
                webView.evaluateJavascript(
                    "if (typeof window.__mosaAndroidNativeFallback === 'function') { window.__mosaAndroidNativeFallback($quoted); }",
                    null
                )
            }
        }
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED
            ) {
                notifPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
    }

    override fun onResume() {
        super.onResume()
        attachServiceListeners()
        webView.onResume()
        webView.resumeTimers()
        MediaPlaybackService.pushStateToUi()
    }

    override fun onPause() {
        // Detach frequent UI state ticks while backgrounded; MediaPlaybackService stays 100% alive!
        MediaPlaybackService.uiStateListener = null
        super.onPause()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    override fun onDestroy() {
        MediaPlaybackService.webActionListener = null
        MediaPlaybackService.uiStateListener = null
        MediaPlaybackService.fallbackListener = null
        // CRITICAL: Do NOT stop MediaPlaybackService if music is playing natively in background!
        if (!MediaPlaybackService.isServicePlaying()) {
            try {
                stopService(Intent(this, MediaPlaybackService::class.java))
            } catch (_: Exception) {}
        }
        webView.keepAwakeInBackground = false
        webView.destroy()
        super.onDestroy()
    }
}
