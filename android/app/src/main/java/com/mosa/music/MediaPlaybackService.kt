package com.mosa.music

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.support.v4.media.MediaMetadataCompat
import android.support.v4.media.session.MediaSessionCompat
import android.support.v4.media.session.PlaybackStateCompat
import androidx.annotation.OptIn
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.media.app.NotificationCompat.MediaStyle
import androidx.media.session.MediaButtonReceiver
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import kotlin.random.Random

@OptIn(UnstableApi::class)
class MediaPlaybackService : Service() {

    data class NativeTrack(
        val id: String,
        val videoId: String,
        val title: String,
        val artist: String,
        val album: String,
        val artwork: String,
        val durationSec: Int,
        val type: String,
        val url: String
    )

    companion object {
        const val CHANNEL_ID = "mosa_music_playback"
        const val NOTIFICATION_ID = 4102

        const val ACTION_PLAY_QUEUE = "com.mosa.music.ACTION_PLAY_QUEUE"
        const val ACTION_NATIVE_PLAY = "com.mosa.music.ACTION_NATIVE_PLAY"
        const val ACTION_NATIVE_PAUSE = "com.mosa.music.ACTION_NATIVE_PAUSE"
        const val ACTION_NATIVE_SEEK = "com.mosa.music.ACTION_NATIVE_SEEK"
        const val ACTION_NATIVE_STEP = "com.mosa.music.ACTION_NATIVE_STEP"
        const val ACTION_NATIVE_VOLUME = "com.mosa.music.ACTION_NATIVE_VOLUME"
        const val ACTION_NATIVE_MODES = "com.mosa.music.ACTION_NATIVE_MODES"
        const val ACTION_PAUSE_FOR_WEBVIEW = "com.mosa.music.ACTION_PAUSE_FOR_WEBVIEW"

        const val ACTION_UPDATE = "com.mosa.music.ACTION_UPDATE"
        const val ACTION_TOGGLE = "com.mosa.music.ACTION_TOGGLE"
        const val ACTION_PLAY = "com.mosa.music.ACTION_PLAY"
        const val ACTION_PAUSE = "com.mosa.music.ACTION_PAUSE"
        const val ACTION_NEXT = "com.mosa.music.ACTION_NEXT"
        const val ACTION_PREV = "com.mosa.music.ACTION_PREV"
        const val ACTION_STOP = "com.mosa.music.ACTION_STOP"

        const val EXTRA_QUEUE_JSON = "queue_json"
        const val EXTRA_START_INDEX = "start_index"
        const val EXTRA_AUTO_PLAY = "auto_play"
        const val EXTRA_SHUFFLE = "shuffle"
        const val EXTRA_REPEAT_MODE = "repeat_mode"
        const val EXTRA_SEEK_MS = "seek_ms"
        const val EXTRA_STEP_DELTA = "step_delta"
        const val EXTRA_VOLUME = "volume"
        const val EXTRA_MUTED = "muted"

        const val EXTRA_TITLE = "title"
        const val EXTRA_ARTIST = "artist"
        const val EXTRA_ALBUM = "album"
        const val EXTRA_ARTWORK = "artwork"
        const val EXTRA_PLAYING = "playing"
        const val EXTRA_DURATION_MS = "duration_ms"
        const val EXTRA_POSITION_MS = "position_ms"

        @Volatile
        private var instance: MediaPlaybackService? = null

        @Volatile
        var webActionListener: ((String) -> Unit)? = null

        @Volatile
        var uiStateListener: ((String) -> Unit)? = null

        @Volatile
        var fallbackListener: ((String) -> Unit)? = null

        fun isServicePlaying(): Boolean {
            val svc = instance ?: return false
            return svc.isPlaying || svc.isBuffering
        }

        fun pushStateToUi() {
            instance?.mainHandler?.post {
                instance?.emitStateToUi(force = true)
            }
        }

        fun getEngineStatusJson(): String {
            val svc = instance
            return JSONObject().apply {
                put("serviceRunning", svc != null)
                put("nativeMode", svc?.nativeMode ?: false)
                put("isPlaying", svc?.isPlaying ?: false)
                put("isBuffering", svc?.isBuffering ?: false)
                put("client", svc?.activeClientLabel ?: "visionOS")
                put("lastError", svc?.lastNativeError ?: YouTubeAudioExtractor.lastError)
                put("trackTitle", svc?.curTitle ?: "")
            }.toString()
        }
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val extractExecutor = Executors.newSingleThreadExecutor()
    private val artExecutor = Executors.newSingleThreadExecutor()

    private lateinit var mediaSession: MediaSessionCompat
    private lateinit var notificationManager: NotificationManager
    private lateinit var exoPlayer: ExoPlayer
    private var serviceWakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null

    private var nativeMode = false
    private val queue = mutableListOf<NativeTrack>()
    private var currentIndex = 0
    private var shuffle = false
    private var repeatMode = "off" // "off" | "all" | "one"
    private var volume = 0.85f
    private var muted = false

    private var curTitle = "Mosa Music"
    private var curArtist = "Mosa Music"
    private var curAlbum = "Mosa Music"
    private var curArtworkUrl = ""
    private var curArtworkBitmap: Bitmap? = null
    private var isPlaying = false
    private var isBuffering = false
    private var durationMs = 0L
    private var positionMs = 0L

    private var playGeneration = 0L
    private var retriedCurrentTrack = false
    private var consecutiveErrors = 0
    private var foregroundActive = false
    private var activeClientLabel = "visionOS"
    private var lastNativeError = ""

    private val progressTicker = object : Runnable {
        override fun run() {
            if (nativeMode && (isPlaying || isBuffering)) {
                positionMs = exoPlayer.currentPosition.coerceAtLeast(0L)
                val dur = exoPlayer.duration
                if (dur != C.TIME_UNSET && dur > 0L) {
                    durationMs = dur
                }
                if (uiStateListener != null) {
                    emitStateToUi(force = false)
                }
                mainHandler.postDelayed(this, 500L)
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        instance = this
        notificationManager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        createChannel()

        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        serviceWakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "MosaMusic:PlaybackWakeLock").apply {
            setReferenceCounted(false)
        }
        try {
            val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
            val wifiMode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                WifiManager.WIFI_MODE_FULL_LOW_LATENCY
            } else {
                @Suppress("DEPRECATION")
                WifiManager.WIFI_MODE_FULL_HIGH_PERF
            }
            wifiLock = wm.createWifiLock(wifiMode, "MosaMusic:PlaybackWifiLock").apply {
                setReferenceCounted(false)
            }
        } catch (_: Exception) {}

        val audioAttrs = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
            .build()

        exoPlayer = ExoPlayer.Builder(this)
            .setAudioAttributes(audioAttrs, /* handleAudioFocus = */ true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .build()

        exoPlayer.volume = volume
        exoPlayer.addListener(object : Player.Listener {
            override fun onPlaybackStateChanged(playbackState: Int) {
                if (!nativeMode) return
                when (playbackState) {
                    Player.STATE_BUFFERING -> {
                        isBuffering = true
                        updateSessionAndNotification()
                        emitStateToUi(force = true)
                    }
                    Player.STATE_READY -> {
                        isBuffering = false
                        consecutiveErrors = 0
                        val dur = exoPlayer.duration
                        if (dur != C.TIME_UNSET && dur > 0L) {
                            durationMs = dur
                        }
                        isPlaying = exoPlayer.isPlaying
                        updateSessionAndNotification()
                        emitStateToUi(force = true)
                        if (isPlaying) startProgressTicker()
                    }
                    Player.STATE_ENDED -> {
                        isBuffering = false
                        handleNativeTrackEnded()
                    }
                    Player.STATE_IDLE -> {
                        isBuffering = false
                    }
                }
            }

            override fun onIsPlayingChanged(playing: Boolean) {
                if (!nativeMode) return
                isPlaying = playing
                if (playing) {
                    isBuffering = false
                    acquirePlaybackLocks()
                    startProgressTicker()
                } else {
                    if (!isBuffering) releasePlaybackLocks()
                    stopProgressTicker()
                }
                positionMs = exoPlayer.currentPosition.coerceAtLeast(0L)
                updateSessionAndNotification()
                emitStateToUi(force = true)
            }

            override fun onPlayerError(error: PlaybackException) {
                if (!nativeMode) return
                lastNativeError = "ExoPlayer ${error.errorCodeName}: ${error.cause?.message?.take(48) ?: ""}"
                handleNativePlaybackError()
            }
        })

        mediaSession = MediaSessionCompat(this, "MosaMusicSession").apply {
            setCallback(object : MediaSessionCompat.Callback() {
                override fun onPlay() {
                    handleMediaButton("play")
                }

                override fun onPause() {
                    handleMediaButton("pause")
                }

                override fun onSkipToNext() {
                    handleMediaButton("next")
                }

                override fun onSkipToPrevious() {
                    handleMediaButton("prev")
                }

                override fun onSeekTo(pos: Long) {
                    if (nativeMode) {
                        seekNative(pos)
                    }
                }

                override fun onStop() {
                    stopPlaybackService()
                }
            })
            isActive = true
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == Intent.ACTION_MEDIA_BUTTON) {
            MediaButtonReceiver.handleIntent(mediaSession, intent)
            return START_STICKY
        }
        val action = intent?.action
        // Immediately satisfy Android 12-15 startForegroundService() contract on foreground-eligible actions
        if (!foregroundActive && (
                action == ACTION_PLAY_QUEUE ||
                action == ACTION_NATIVE_PLAY ||
                action == ACTION_NATIVE_STEP ||
                (action == ACTION_UPDATE && intent.getBooleanExtra(EXTRA_PLAYING, false))
            )
        ) {
            ensureForegroundNotification()
        }
        when (action) {
            ACTION_PLAY_QUEUE -> {
                val json = intent.getStringExtra(EXTRA_QUEUE_JSON) ?: "[]"
                val idx = intent.getIntExtra(EXTRA_START_INDEX, 0)
                val autoPlay = intent.getBooleanExtra(EXTRA_AUTO_PLAY, true)
                shuffle = intent.getBooleanExtra(EXTRA_SHUFFLE, shuffle)
                repeatMode = intent.getStringExtra(EXTRA_REPEAT_MODE) ?: repeatMode
                loadAndPlayNativeQueue(json, idx, autoPlay)
            }
            ACTION_NATIVE_PLAY -> {
                if (nativeMode) resumeOrStartNative() else webActionListener?.invoke("play")
            }
            ACTION_NATIVE_PAUSE -> {
                if (nativeMode) pauseNative() else webActionListener?.invoke("pause")
            }
            ACTION_NATIVE_SEEK -> {
                val ms = intent.getLongExtra(EXTRA_SEEK_MS, 0L)
                if (nativeMode) seekNative(ms)
            }
            ACTION_NATIVE_STEP -> {
                val delta = intent.getIntExtra(EXTRA_STEP_DELTA, 1)
                if (nativeMode) stepNative(delta) else webActionListener?.invoke(if (delta >= 0) "next" else "prev")
            }
            ACTION_NATIVE_VOLUME -> {
                volume = intent.getFloatExtra(EXTRA_VOLUME, volume).coerceIn(0f, 1f)
                muted = intent.getBooleanExtra(EXTRA_MUTED, muted)
                exoPlayer.volume = if (muted) 0f else volume
            }
            ACTION_NATIVE_MODES -> {
                shuffle = intent.getBooleanExtra(EXTRA_SHUFFLE, shuffle)
                repeatMode = intent.getStringExtra(EXTRA_REPEAT_MODE) ?: repeatMode
            }
            ACTION_PAUSE_FOR_WEBVIEW -> {
                pauseNativeForWebView()
            }
            ACTION_TOGGLE -> handleMediaButton("toggle")
            ACTION_PLAY -> handleMediaButton("play")
            ACTION_PAUSE -> handleMediaButton("pause")
            ACTION_NEXT -> handleMediaButton("next")
            ACTION_PREV -> handleMediaButton("prev")
            ACTION_STOP -> {
                stopPlaybackService()
                return START_NOT_STICKY
            }
            ACTION_UPDATE -> {
                handleWebViewMetadataUpdate(intent)
            }
            else -> {
                if (!foregroundActive) {
                    ensureForegroundNotification()
                }
            }
        }
        return START_STICKY
    }

    private fun handleMediaButton(cmd: String) {
        if (!nativeMode) {
            webActionListener?.invoke(cmd)
            return
        }
        when (cmd) {
            "play" -> resumeOrStartNative()
            "pause" -> pauseNative()
            "toggle" -> if (isPlaying || isBuffering) pauseNative() else resumeOrStartNative()
            "next" -> stepNative(1)
            "prev" -> stepNative(-1)
        }
    }

    private fun loadAndPlayNativeQueue(queueJson: String, startIndex: Int, autoPlay: Boolean) {
        val parsed = mutableListOf<NativeTrack>()
        try {
            val arr = JSONArray(queueJson)
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                parsed.add(
                    NativeTrack(
                        id = o.optString("id", ""),
                        videoId = o.optString("videoId", ""),
                        title = o.optString("title", "Mosa Music").ifBlank { "Mosa Music" },
                        artist = o.optString("artist", "Mosa Music").ifBlank { "Mosa Music" },
                        album = o.optString("album", "Mosa Music").ifBlank { "Mosa Music" },
                        artwork = o.optString("artwork", ""),
                        durationSec = o.optInt("duration", 0).coerceAtLeast(0),
                        type = o.optString("type", "youtube"),
                        url = o.optString("url", "")
                    )
                )
            }
        } catch (_: Exception) {}

        if (parsed.isEmpty()) return

        nativeMode = true
        if (autoPlay) acquirePlaybackLocks()
        queue.clear()
        queue.addAll(parsed)
        currentIndex = startIndex.coerceIn(0, queue.lastIndex)
        consecutiveErrors = 0
        playCurrentNativeTrack(autoPlay = autoPlay, forceRefreshUrl = false)
    }

    private fun playCurrentNativeTrack(autoPlay: Boolean, forceRefreshUrl: Boolean) {
        val track = queue.getOrNull(currentIndex) ?: return
        val gen = ++playGeneration
        retriedCurrentTrack = forceRefreshUrl

        curTitle = track.title
        curArtist = track.artist
        curAlbum = track.album
        durationMs = track.durationSec * 1000L
        positionMs = 0L
        isBuffering = autoPlay
        isPlaying = autoPlay
        if (autoPlay) acquirePlaybackLocks() else releasePlaybackLocks()

        updateArtworkIfChanged(track.artwork)
        // Enter foreground IMMEDIATELY so Android 12-15 never times out waiting for network!
        updateSessionAndNotification()
        emitStateToUi(force = true)

        exoPlayer.stop()
        exoPlayer.clearMediaItems()

        if (!autoPlay) {
            isBuffering = false
            isPlaying = false
            updateSessionAndNotification()
            emitStateToUi(force = true)
            return
        }

        // Direct HTTPS stream (e.g. non-YouTube audio URL)
        if (track.type != "youtube" && track.url.startsWith("https://")) {
            startExoStream(
                gen = gen,
                streamUrl = track.url,
                userAgent = "MosaMusic/1.0 (Android)",
                extractedDurSec = track.durationSec
            )
            return
        }

        val videoId = track.videoId
        if (videoId.isBlank()) {
            handleNativePlaybackError()
            return
        }

        extractExecutor.execute {
            val extracted = YouTubeAudioExtractor.extract(videoId, forceRefresh = forceRefreshUrl)
            mainHandler.post {
                if (gen != playGeneration || !nativeMode) return@post
                if (extracted == null) {
                    lastNativeError = YouTubeAudioExtractor.lastError.ifBlank { "Extract failed" }
                    handleNativePlaybackError()
                    return@post
                }
                activeClientLabel = extracted.clientLabel
                lastNativeError = ""
                startExoStream(
                    gen = gen,
                    streamUrl = extracted.url,
                    userAgent = extracted.userAgent,
                    extractedDurSec = extracted.durationSec
                )
            }
        }
    }

    private fun startExoStream(gen: Long, streamUrl: String, userAgent: String, extractedDurSec: Int) {
        if (gen != playGeneration || !nativeMode) return
        if (extractedDurSec > 0) {
            durationMs = extractedDurSec * 1000L
        }
        try {
            val factory = DefaultHttpDataSource.Factory()
                .setUserAgent(userAgent)
                .setAllowCrossProtocolRedirects(true)
                .setConnectTimeoutMs(10_000)
                .setReadTimeoutMs(15_000)

            val mediaSource = ProgressiveMediaSource.Factory(factory)
                .createMediaSource(MediaItem.fromUri(streamUrl))

            exoPlayer.volume = if (muted) 0f else volume
            exoPlayer.setMediaSource(mediaSource)
            exoPlayer.prepare()
            exoPlayer.playWhenReady = true
            startProgressTicker()
        } catch (_: Exception) {
            handleNativePlaybackError()
        }
    }

    private fun resumeOrStartNative() {
        val track = queue.getOrNull(currentIndex) ?: return
        if (exoPlayer.playbackState == Player.STATE_IDLE || exoPlayer.mediaItemCount == 0) {
            playCurrentNativeTrack(autoPlay = true, forceRefreshUrl = false)
            return
        }
        if (exoPlayer.playbackState == Player.STATE_ENDED) {
            exoPlayer.seekTo(0L)
        }
        exoPlayer.playWhenReady = true
        exoPlayer.play()
        isPlaying = true
        acquirePlaybackLocks()
        startProgressTicker()
        updateSessionAndNotification()
        emitStateToUi(force = true)
    }

    private fun pauseNative() {
        exoPlayer.pause()
        isPlaying = false
        isBuffering = false
        releasePlaybackLocks()
        stopProgressTicker()
        positionMs = exoPlayer.currentPosition.coerceAtLeast(0L)
        updateSessionAndNotification()
        emitStateToUi(force = true)
    }

    private fun pauseNativeForWebView() {
        playGeneration++
        nativeMode = false
        stopProgressTicker()
        exoPlayer.stop()
        exoPlayer.clearMediaItems()
        isPlaying = false
        isBuffering = false
    }

    private fun seekNative(posMs: Long) {
        val target = posMs.coerceAtLeast(0L)
        exoPlayer.seekTo(target)
        positionMs = target
        updateSessionAndNotification()
        emitStateToUi(force = true)
    }

    private fun stepNative(delta: Int) {
        if (queue.isEmpty()) return
        if (delta < 0 && exoPlayer.currentPosition > 3500L) {
            seekNative(0L)
            return
        }
        val nextIdx = computeNextIndex(delta)
        if (nextIdx == -1) {
            pauseNative()
            return
        }
        currentIndex = nextIdx
        playCurrentNativeTrack(autoPlay = true, forceRefreshUrl = false)
    }

    private fun computeNextIndex(delta: Int): Int {
        if (queue.isEmpty()) return -1
        if (queue.size == 1) return 0
        if (shuffle && delta > 0) {
            var candidate = currentIndex
            var tries = 0
            while (candidate == currentIndex && tries < 8) {
                candidate = Random.nextInt(queue.size)
                tries++
            }
            return candidate
        }
        val next = currentIndex + delta
        return when {
            next in queue.indices -> next
            delta > 0 -> 0
            else -> queue.lastIndex
        }
    }

    private fun handleNativeTrackEnded() {
        if (repeatMode == "one") {
            exoPlayer.seekTo(0L)
            exoPlayer.play()
            positionMs = 0L
            isPlaying = true
            updateSessionAndNotification()
            emitStateToUi(force = true)
            return
        }
        val isLast = !shuffle && currentIndex >= queue.lastIndex
        if (isLast && repeatMode == "off") {
            isPlaying = false
            positionMs = durationMs
            stopProgressTicker()
            updateSessionAndNotification()
            emitStateToUi(force = true)
            return
        }
        stepNative(1)
    }

    private fun handleNativePlaybackError() {
        val track = queue.getOrNull(currentIndex)
        if (track != null && track.videoId.isNotBlank() && !retriedCurrentTrack) {
            YouTubeAudioExtractor.invalidate(track.videoId)
            playCurrentNativeTrack(autoPlay = true, forceRefreshUrl = true)
            return
        }

        consecutiveErrors++
        isBuffering = false
        isPlaying = false
        stopProgressTicker()

        // If the WebView Activity is alive in foreground, hand off fallback to JS (e.g. /api/alt-video or IFrame)
        val fb = fallbackListener
        if (fb != null && track != null && track.videoId.isNotBlank()) {
            nativeMode = false
            exoPlayer.stop()
            fb.invoke(track.videoId)
            return
        }

        // In background (UI detached): automatically advance to next playable track so music never dies!
        if (consecutiveErrors <= 4 && queue.size > 1) {
            mainHandler.postDelayed({
                if (nativeMode) stepNative(1)
            }, 600L)
        } else {
            updateSessionAndNotification()
        }
    }

    private fun handleWebViewMetadataUpdate(intent: Intent) {
        if (nativeMode) {
            // Native ExoPlayer owns playback; ignore stale WebView metadata updates
            return
        }
        curTitle = intent.getStringExtra(EXTRA_TITLE)?.takeIf { it.isNotBlank() } ?: "Mosa Music"
        curArtist = intent.getStringExtra(EXTRA_ARTIST)?.takeIf { it.isNotBlank() } ?: "Mosa Music"
        curAlbum = intent.getStringExtra(EXTRA_ALBUM)?.takeIf { it.isNotBlank() } ?: "Mosa Music"
        isPlaying = intent.getBooleanExtra(EXTRA_PLAYING, false)
        isBuffering = false
        durationMs = intent.getLongExtra(EXTRA_DURATION_MS, 0L).coerceAtLeast(0L)
        positionMs = intent.getLongExtra(EXTRA_POSITION_MS, 0L).coerceAtLeast(0L)

        updateArtworkIfChanged(intent.getStringExtra(EXTRA_ARTWORK) ?: "")

        // NOTE: Do NOT request AudioFocus in WebView fallback mode so we never steal focus from WebView!
        if (isPlaying) {
            acquirePlaybackLocks()
        } else {
            releasePlaybackLocks()
        }
        updateSessionAndNotification()
    }

    private fun acquirePlaybackLocks() {
        try {
            if (serviceWakeLock?.isHeld == false) {
                serviceWakeLock?.acquire(6L * 60L * 60L * 1000L)
            }
        } catch (_: Exception) {}
        try {
            if (wifiLock?.isHeld == false) {
                wifiLock?.acquire()
            }
        } catch (_: Exception) {}
    }

    private fun releasePlaybackLocks() {
        try {
            if (serviceWakeLock?.isHeld == true) {
                serviceWakeLock?.release()
            }
        } catch (_: Exception) {}
        try {
            if (wifiLock?.isHeld == true) {
                wifiLock?.release()
            }
        } catch (_: Exception) {}
    }

    private fun updateArtworkIfChanged(nextArtUrl: String) {
        if (nextArtUrl == curArtworkUrl) return
        curArtworkUrl = nextArtUrl
        curArtworkBitmap = null
        if (nextArtUrl.startsWith("https://")) {
            fetchArtworkAsync(nextArtUrl)
        }
    }

    private fun fetchArtworkAsync(urlStr: String) {
        artExecutor.execute {
            var conn: HttpURLConnection? = null
            try {
                conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 6000
                    readTimeout = 6000
                    instanceFollowRedirects = true
                }
                conn.inputStream.use { stream ->
                    val bmp = BitmapFactory.decodeStream(stream)
                    if (bmp != null) {
                        mainHandler.post {
                            if (curArtworkUrl == urlStr) {
                                curArtworkBitmap = bmp
                                updateSessionAndNotification()
                            }
                        }
                    }
                }
            } catch (_: Exception) {
            } finally {
                try { conn?.disconnect() } catch (_: Exception) {}
            }
        }
    }

    private fun startProgressTicker() {
        mainHandler.removeCallbacks(progressTicker)
        mainHandler.postDelayed(progressTicker, 450L)
    }

    private fun stopProgressTicker() {
        mainHandler.removeCallbacks(progressTicker)
    }

    private fun emitStateToUi(force: Boolean) {
        val listener = uiStateListener ?: return
        if (!nativeMode && !force) return
        val track = queue.getOrNull(currentIndex)
        val payload = JSONObject().apply {
            put("nativeMode", nativeMode)
            put("trackId", track?.id ?: "")
            put("videoId", track?.videoId ?: "")
            put("title", curTitle)
            put("artist", curArtist)
            put("album", curAlbum)
            put("artwork", curArtworkUrl)
            put("isPlaying", isPlaying)
            put("isBuffering", isBuffering)
            put("currentSec", positionMs / 1000.0)
            put("durationSec", durationMs / 1000.0)
            put("queueIndex", currentIndex)
            put("repeatMode", repeatMode)
            put("shuffle", shuffle)
        }
        listener.invoke(payload.toString())
    }

    private fun ensureForegroundNotification() {
        updateSessionAndNotification()
    }

    private fun updateSessionAndNotification() {
        val stateCode = when {
            isBuffering -> PlaybackStateCompat.STATE_BUFFERING
            isPlaying -> PlaybackStateCompat.STATE_PLAYING
            else -> PlaybackStateCompat.STATE_PAUSED
        }
        val actions = PlaybackStateCompat.ACTION_PLAY or
            PlaybackStateCompat.ACTION_PAUSE or
            PlaybackStateCompat.ACTION_PLAY_PAUSE or
            PlaybackStateCompat.ACTION_SKIP_TO_NEXT or
            PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS or
            PlaybackStateCompat.ACTION_SEEK_TO or
            PlaybackStateCompat.ACTION_STOP

        mediaSession.setPlaybackState(
            PlaybackStateCompat.Builder()
                .setActions(actions)
                .setState(stateCode, positionMs, if (isPlaying) 1.0f else 0.0f)
                .build()
        )

        val metaBuilder = MediaMetadataCompat.Builder()
            .putString(MediaMetadataCompat.METADATA_KEY_TITLE, curTitle)
            .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, curArtist)
            .putString(MediaMetadataCompat.METADATA_KEY_ALBUM, curAlbum)
        if (durationMs > 0L) {
            metaBuilder.putLong(MediaMetadataCompat.METADATA_KEY_DURATION, durationMs)
        }
        curArtworkBitmap?.let {
            metaBuilder.putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, it)
        }
        mediaSession.setMetadata(metaBuilder.build())

        val notification = buildNotification()
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ServiceCompat.startForeground(
                    this,
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                )
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
            foregroundActive = true
        } catch (_: Exception) {
            try {
                notificationManager.notify(NOTIFICATION_ID, notification)
            } catch (_: Exception) {}
        }
    }

    private fun buildNotification(): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val contentPi = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val prevPi = serviceActionPendingIntent(ACTION_PREV, 1)
        val togglePi = serviceActionPendingIntent(ACTION_TOGGLE, 2)
        val nextPi = serviceActionPendingIntent(ACTION_NEXT, 3)
        val stopPi = serviceActionPendingIntent(ACTION_STOP, 4)

        val playPauseIcon = if (isPlaying || isBuffering) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play
        val playPauseLabel = if (isPlaying || isBuffering) "Pause" else "Play"

        val builder = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_music_note_notif)
            .setContentTitle(curTitle)
            .setContentText(curArtist)
            .setSubText("Mosa Music")
            .setContentIntent(contentPi)
            .setDeleteIntent(stopPi)
            .setCategory(NotificationCompat.CATEGORY_TRANSPORT)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setSilent(true)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOnlyAlertOnce(true)
            .setOngoing(isPlaying || isBuffering)
            .addAction(android.R.drawable.ic_media_previous, "Previous", prevPi)
            .addAction(playPauseIcon, playPauseLabel, togglePi)
            .addAction(android.R.drawable.ic_media_next, "Next", nextPi)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop", stopPi)
            .setStyle(
                MediaStyle()
                    .setMediaSession(mediaSession.sessionToken)
                    .setShowActionsInCompactView(0, 1, 2)
            )

        curArtworkBitmap?.let { builder.setLargeIcon(it) }
        return builder.build()
    }

    private fun serviceActionPendingIntent(action: String, reqCode: Int): PendingIntent {
        val intent = Intent(this, MediaPlaybackService::class.java).apply {
            this.action = action
        }
        return PendingIntent.getService(
            this,
            reqCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Mosa Music Playback",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Menjaga pemutaran musik tetap berjalan di latar belakang"
                setShowBadge(false)
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            }
            notificationManager.createNotificationChannel(channel)
        }
    }

    private fun stopPlaybackService() {
        playGeneration++
        nativeMode = false
        isPlaying = false
        isBuffering = false
        stopProgressTicker()
        releasePlaybackLocks()
        try {
            exoPlayer.stop()
            exoPlayer.clearMediaItems()
        } catch (_: Exception) {}
        foregroundActive = false
        emitStateToUi(force = true)
        try {
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        } catch (_: Exception) {}
        stopSelf()
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        // Keep playing nonstop when the user leaves or swipes the app away!
        if (isPlaying || isBuffering) {
            acquirePlaybackLocks()
            updateSessionAndNotification()
        } else {
            stopPlaybackService()
        }
        super.onTaskRemoved(rootIntent)
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        instance = null
        playGeneration++
        stopProgressTicker()
        releasePlaybackLocks()
        try {
            exoPlayer.release()
        } catch (_: Exception) {}
        try {
            mediaSession.isActive = false
            mediaSession.release()
        } catch (_: Exception) {}
        extractExecutor.shutdownNow()
        artExecutor.shutdownNow()
        super.onDestroy()
    }
}
