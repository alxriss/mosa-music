package com.mosa.music

import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap

/**
 * Resolves full-length, non-throttled audio/mp4 streaming URLs directly from the Android
 * device's own IP using YouTube's VISIONOS Innertube client (matching NewPipeExtractor v0.27.1),
 * which supports unbounded HTTP 200 GET and full byte-range 206 seeking without 403/PO-token errors.
 */
object YouTubeAudioExtractor {

    data class ExtractedAudio(
        val url: String,
        val userAgent: String,
        val clientLabel: String,
        val durationSec: Int,
        val expiresAtMs: Long
    )

    private const val VISIONOS_CLIENT_ID = "101"
    private const val VISIONOS_CLIENT_NAME = "VISIONOS"
    private const val VISIONOS_CLIENT_VERSION = "1.04"
    private const val VISIONOS_DEVICE_MODEL = "RealityDevice17,1"
    private const val VISIONOS_OS_VERSION = "26.6.0.23O770"
    private const val VISIONOS_UA =
        "com.google.visionos.youtube/$VISIONOS_CLIENT_VERSION($VISIONOS_DEVICE_MODEL; U; CPU visionOS 26_6_0 like Mac OS X; ID)"

    private const val CACHE_TTL_MS = 3L * 60L * 60L * 1000L
    private const val VISITOR_TTL_MS = 3L * 60L * 60L * 1000L

    private val cache = ConcurrentHashMap<String, ExtractedAudio>()

    @Volatile
    private var cachedVisitorData: String = ""

    @Volatile
    private var visitorFetchedAtMs: Long = 0L

    @Volatile
    var lastError: String = ""
        private set

    fun invalidate(videoId: String) {
        if (videoId.isNotBlank()) cache.remove(videoId)
    }

    fun extract(videoId: String, forceRefresh: Boolean = false): ExtractedAudio? {
        if (videoId.isBlank()) return null
        val now = System.currentTimeMillis()
        if (!forceRefresh) {
            val hit = cache[videoId]
            if (hit != null && hit.expiresAtMs > now) {
                lastError = ""
                return hit
            }
        }

        val vd = getOrFetchVisitorData(forceRefresh = forceRefresh)
        val primary = fetchVisionOsStream(videoId, vd)
        if (primary != null) {
            lastError = ""
            putCache(videoId, primary)
            return primary
        }

        // Retry once with a fresh visitorData token in case the cached session rotated
        val freshVd = getOrFetchVisitorData(forceRefresh = true)
        val retry = fetchVisionOsStream(videoId, freshVd)
        if (retry != null) {
            lastError = ""
            putCache(videoId, retry)
            return retry
        }

        return null
    }

    private fun putCache(videoId: String, item: ExtractedAudio) {
        if (cache.size > 160) cache.clear()
        cache[videoId] = item
    }

    private fun buildVisionOsClientJson(visitorData: String): JSONObject {
        return JSONObject().apply {
            put("clientName", VISIONOS_CLIENT_NAME)
            put("clientVersion", VISIONOS_CLIENT_VERSION)
            put("deviceMake", "Apple")
            put("deviceModel", VISIONOS_DEVICE_MODEL)
            put("osName", "visionOS")
            put("osVersion", VISIONOS_OS_VERSION)
            put("hl", "en")
            put("gl", "ID")
            put("utcOffsetMinutes", 0)
            if (visitorData.isNotBlank()) {
                put("visitorData", visitorData)
            }
        }
    }

    private fun getOrFetchVisitorData(forceRefresh: Boolean): String {
        val now = System.currentTimeMillis()
        if (!forceRefresh && cachedVisitorData.isNotBlank() && (now - visitorFetchedAtMs) < VISITOR_TTL_MS) {
            return cachedVisitorData
        }
        var conn: HttpURLConnection? = null
        return try {
            val payload = JSONObject().apply {
                put("context", JSONObject().put("client", buildVisionOsClientJson("")))
            }
            conn = (URL("https://youtubei.googleapis.com/youtubei/v1/visitor_id?prettyPrint=false")
                .openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 8000
                readTimeout = 8000
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
                setRequestProperty("User-Agent", VISIONOS_UA)
                setRequestProperty("X-YouTube-Client-Name", VISIONOS_CLIENT_ID)
                setRequestProperty("X-YouTube-Client-Version", VISIONOS_CLIENT_VERSION)
                setRequestProperty("Accept", "application/json")
            }
            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { w ->
                w.write(payload.toString())
                w.flush()
            }
            if (conn.responseCode in 200..299) {
                val body = BufferedReader(InputStreamReader(conn.inputStream, Charsets.UTF_8)).use { it.readText() }
                val vd = JSONObject(body).optJSONObject("responseContext")?.optString("visitorData", "") ?: ""
                if (vd.isNotBlank()) {
                    cachedVisitorData = vd
                    visitorFetchedAtMs = now
                    return vd
                }
            }
            cachedVisitorData
        } catch (_: Exception) {
            cachedVisitorData
        } finally {
            try { conn?.disconnect() } catch (_: Exception) {}
        }
    }

    private fun fetchVisionOsStream(videoId: String, visitorData: String): ExtractedAudio? {
        var conn: HttpURLConnection? = null
        return try {
            val payload = JSONObject().apply {
                put("context", JSONObject().put("client", buildVisionOsClientJson(visitorData)))
                put("videoId", videoId)
                put("contentCheckOk", true)
                put("racyCheckOk", true)
            }

            conn = (URL("https://youtubei.googleapis.com/youtubei/v1/player?prettyPrint=false")
                .openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 9000
                readTimeout = 12000
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
                setRequestProperty("User-Agent", VISIONOS_UA)
                setRequestProperty("X-YouTube-Client-Name", VISIONOS_CLIENT_ID)
                setRequestProperty("X-YouTube-Client-Version", VISIONOS_CLIENT_VERSION)
                if (visitorData.isNotBlank()) {
                    setRequestProperty("X-Goog-Visitor-Id", visitorData)
                }
                setRequestProperty("Accept", "application/json")
            }

            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { writer ->
                writer.write(payload.toString())
                writer.flush()
            }

            val code = conn.responseCode
            if (code !in 200..299) {
                lastError = "VISIONOS HTTP $code"
                return null
            }

            val body = BufferedReader(InputStreamReader(conn.inputStream, Charsets.UTF_8)).use { it.readText() }
            val root = JSONObject(body)
            val playability = root.optJSONObject("playabilityStatus")
            val status = playability?.optString("status", "") ?: ""
            if (status != "OK") {
                val reason = playability?.optString("reason", "") ?: ""
                lastError = "VISIONOS $status ${reason.take(40)}".trim()
                return null
            }

            val streamingData = root.optJSONObject("streamingData")
            val adaptive = streamingData?.optJSONArray("adaptiveFormats")
            if (adaptive == null) {
                lastError = "VISIONOS no adaptiveFormats"
                return null
            }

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
                    140 -> 500_000 + bitrate // 128kbps AAC MP4 (fast, universal, 200 OK)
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

            val chosenUrl = bestMp4Url ?: bestAnyUrl
            if (chosenUrl == null) {
                lastError = "VISIONOS no direct audio URL"
                return null
            }

            val durSec = root.optJSONObject("videoDetails")?.optString("lengthSeconds", "0")?.toIntOrNull() ?: 0
            val ttl = (streamingData.optString("expiresInSeconds", "14400").toLongOrNull() ?: 14400L)
                .coerceAtMost(CACHE_TTL_MS / 1000L)

            ExtractedAudio(
                url = chosenUrl,
                userAgent = VISIONOS_UA,
                clientLabel = "visionOS",
                durationSec = durSec,
                expiresAtMs = System.currentTimeMillis() + (ttl - 120L).coerceAtLeast(600L) * 1000L
            )
        } catch (e: Exception) {
            lastError = "VISIONOS ${e.javaClass.simpleName}: ${e.message?.take(48) ?: ""}"
            null
        } finally {
            try { conn?.disconnect() } catch (_: Exception) {}
        }
    }
}
