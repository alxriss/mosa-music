package com.mosa.music

import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap

/**
 * Resolves direct audio/mp4 streaming URLs directly from the Android device's own network
 * using YouTube Innertube mobile clients (IOS primary, ANDROID_VR fallback) so ExoPlayer
 * inside MediaPlaybackService plays music 100% natively in the background without WebView.
 */
object YouTubeAudioExtractor {

    data class ExtractedAudio(
        val url: String,
        val userAgent: String,
        val durationSec: Int,
        val expiresAtMs: Long
    )

    private const val IOS_UA = "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)"
    private const val VR_UA = "com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip"
    private const val CACHE_TTL_MS = 3L * 60L * 60L * 1000L

    private val cache = ConcurrentHashMap<String, ExtractedAudio>()

    fun invalidate(videoId: String) {
        if (videoId.isNotBlank()) cache.remove(videoId)
    }

    fun extract(videoId: String, forceRefresh: Boolean = false): ExtractedAudio? {
        if (videoId.isBlank()) return null
        val now = System.currentTimeMillis()
        if (!forceRefresh) {
            val hit = cache[videoId]
            if (hit != null && hit.expiresAtMs > now) {
                return hit
            }
        }

        val iosResult = fetchWithClient(
            videoId = videoId,
            userAgent = IOS_UA,
            clientJson = JSONObject().apply {
                put("clientName", "IOS")
                put("clientVersion", "20.10.4")
                put("deviceMake", "Apple")
                put("deviceModel", "iPhone16,2")
                put("osName", "iPhone")
                put("osVersion", "18.3.2.22D82")
                put("hl", "en")
                put("gl", "ID")
            }
        )
        if (iosResult != null) {
            putCache(videoId, iosResult)
            return iosResult
        }

        val vrResult = fetchWithClient(
            videoId = videoId,
            userAgent = VR_UA,
            clientJson = JSONObject().apply {
                put("clientName", "ANDROID_VR")
                put("clientVersion", "1.60.19")
                put("deviceMake", "Oculus")
                put("deviceModel", "Quest 3")
                put("osName", "Android")
                put("osVersion", "12L")
                put("androidSdkVersion", 32)
                put("hl", "en")
                put("gl", "ID")
            }
        )
        if (vrResult != null) {
            putCache(videoId, vrResult)
            return vrResult
        }

        return null
    }

    private fun putCache(videoId: String, item: ExtractedAudio) {
        if (cache.size > 160) {
            cache.clear()
        }
        cache[videoId] = item
    }

    private fun fetchWithClient(
        videoId: String,
        userAgent: String,
        clientJson: JSONObject
    ): ExtractedAudio? {
        var conn: HttpURLConnection? = null
        return try {
            val payload = JSONObject().apply {
                put("context", JSONObject().put("client", clientJson))
                put("videoId", videoId)
                put("contentCheckOk", true)
                put("racyCheckOk", true)
            }

            conn = (URL("https://www.youtube.com/youtubei/v1/player?prettyPrint=false").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 9000
                readTimeout = 12000
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
                setRequestProperty("User-Agent", userAgent)
                setRequestProperty("Accept", "application/json")
            }

            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { writer ->
                writer.write(payload.toString())
                writer.flush()
            }

            if (conn.responseCode !in 200..299) return null

            val body = BufferedReader(InputStreamReader(conn.inputStream, Charsets.UTF_8)).use { it.readText() }
            val root = JSONObject(body)
            val status = root.optJSONObject("playabilityStatus")?.optString("status", "") ?: ""
            if (status != "OK") return null

            val streamingData = root.optJSONObject("streamingData") ?: return null
            val adaptive = streamingData.optJSONArray("adaptiveFormats") ?: return null

            var bestMp4Url: String? = null
            var bestMp4Score = -1
            var bestAnyUrl: String? = null
            var bestAnyScore = -1

            for (i in 0 until adaptive.length()) {
                val fmt = adaptive.optJSONObject(i) ?: continue
                val mime = fmt.optString("mimeType", "")
                if (!mime.startsWith("audio/")) continue
                val directUrl = fmt.optString("url", "")
                if (!directUrl.startsWith("https://")) continue

                val itag = fmt.optInt("itag", 0)
                val bitrate = fmt.optInt("bitrate", 0)
                val score = when (itag) {
                    140 -> 500_000 + bitrate // 128kbps AAC MP4 (gold standard for ExoPlayer)
                    141 -> 600_000 + bitrate // 256kbps AAC MP4
                    251 -> 400_000 + bitrate // 160kbps Opus WebM
                    139 -> 300_000 + bitrate // 48kbps AAC MP4
                    else -> bitrate
                }

                if (mime.startsWith("audio/mp4") && score > bestMp4Score) {
                    bestMp4Score = score
                    bestMp4Url = directUrl
                }
                if (score > bestAnyScore) {
                    bestAnyScore = score
                    bestAnyUrl = directUrl
                }
            }

            val chosenUrl = bestMp4Url ?: bestAnyUrl ?: return null
            val durSec = root.optJSONObject("videoDetails")?.optString("lengthSeconds", "0")?.toIntOrNull() ?: 0
            val ttl = (streamingData.optString("expiresInSeconds", "14400").toLongOrNull() ?: 14400L)
                .coerceAtMost(CACHE_TTL_MS / 1000L)

            ExtractedAudio(
                url = chosenUrl,
                userAgent = userAgent,
                durationSec = durSec,
                expiresAtMs = System.currentTimeMillis() + (ttl - 120L).coerceAtLeast(600L) * 1000L
            )
        } catch (_: Exception) {
            null
        } finally {
            try { conn?.disconnect() } catch (_: Exception) {}
        }
    }
}
