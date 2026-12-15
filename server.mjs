import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const musicDir = path.join(root, "music");
const port = Number(process.env.PORT) || 3456;

const AUDIO_EXTENSIONS = new Set([".mp3", ".m4a", ".wav", ".ogg", ".flac", ".aac", ".opus", ".webm"]);

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".opus": "audio/ogg",
  ".flac": "audio/flac",
  ".webm": "audio/webm",
};

const NO_STORE_EXTENSIONS = new Set([".html", ".css", ".js", ".json"]);

// Ensure personal PC music folder exists
try {
  fs.mkdirSync(musicDir, { recursive: true });
} catch {}

// Lightweight in-memory search, lyrics, Spotify, browse, radio, discover & embed-check cache
const searchCache = new Map();
const lyricsCache = new Map();
const spotifyCache = new Map();
const embedCheckCache = new Map();
const artistCache = new Map();
const albumCache = new Map();
const radioCache = new Map();
const mixCache = new Map();
let discoverCache = { ts: 0, payload: null, inflight: null };
const CACHE_TTL_MS = 5 * 60 * 1000;
const LYRICS_TTL_MS = 30 * 60 * 1000;
const SPOTIFY_TTL_MS = 10 * 60 * 1000;
const EMBED_CHECK_TTL_MS = 30 * 60 * 1000;
const BROWSE_TTL_MS = 30 * 60 * 1000;
const RADIO_TTL_MS = 15 * 60 * 1000;
const DISCOVER_TTL_MS = 25 * 60 * 1000;

function sendJson(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
    "CDN-Cache-Control": "no-store",
    "Cloudflare-CDN-Cache-Control": "no-store",
  });
  res.end(JSON.stringify(payload));
}

function parseDurationText(text) {
  if (!text || typeof text !== "string") return 0;
  const parts = text.trim().split(":").map((n) => Number(n));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function parseLrcText(lrc) {
  if (!lrc || typeof lrc !== "string") return [];
  const lines = [];
  const regex = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;
  for (const rawLine of lrc.split(/\r?\n/)) {
    const timestamps = [];
    let m;
    regex.lastIndex = 0;
    while ((m = regex.exec(rawLine)) !== null) {
      const min = Number(m[1]) || 0;
      const sec = Number(m[2]) || 0;
      const frac = m[3] ? Number(m[3].padEnd(3, "0")) / 1000 : 0;
      timestamps.push(min * 60 + sec + frac);
    }
    const text = rawLine.replace(regex, "").trim();
    if (!text || timestamps.length === 0) continue;
    for (const time of timestamps) {
      lines.push({ time, text });
    }
  }
  lines.sort((a, b) => a.time - b.time);
  return lines;
}

function cleanSongMetadataForLyrics(raw) {
  return String(raw || "")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\((?:official|lyric|audio|video|mv|hd|hq|remaster|remix|feat\.?|ft\.?)[^)]*\)/gi, " ")
    .replace(/(?:official\s+(?:music\s+)?video|official\s+audio|lyric\s+video|lyrics)/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function fetchLyricsFromLrclib(title, artist, durationSec = 0) {
  const cleanTitle = cleanSongMetadataForLyrics(title);
  const cleanArtist = cleanSongMetadataForLyrics(artist);
  if (!cleanTitle) return { found: false, source: "LRCLIB", isSynced: false, lines: [] };

  const cacheKey = `${cleanTitle.toLowerCase()}::${cleanArtist.toLowerCase()}`;
  const cached = lyricsCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < LYRICS_TTL_MS) {
    return cached.payload;
  }

  const headers = {
    Accept: "application/json",
    "User-Agent": "MosaMusic/1.0 (https://mosamusic.my.id)",
  };

  let best = null;

  if (cleanArtist && cleanArtist !== "Mosa Ensemble" && cleanArtist !== "PC Music Library") {
    try {
      const params = new URLSearchParams({
        track_name: cleanTitle,
        artist_name: cleanArtist,
      });
      if (durationSec > 30) params.set("duration", String(Math.round(durationSec)));
      const r = await fetch(`https://lrclib.net/api/get?${params.toString()}`, {
        headers,
        signal: AbortSignal.timeout(7000),
      });
      if (r.ok) {
        const d = await r.json();
        if (d && (d.syncedLyrics || d.plainLyrics)) best = d;
      }
    } catch {}
  }

  if (!best) {
    try {
      const q = cleanArtist && !/library|local|unknown/i.test(cleanArtist)
        ? `${cleanArtist} ${cleanTitle}`
        : cleanTitle;
      const r = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(q)}`, {
        headers,
        signal: AbortSignal.timeout(8000),
      });
      if (r.ok) {
        const arr = await r.json();
        if (Array.isArray(arr) && arr.length > 0) {
          best = arr.find((x) => x.syncedLyrics) || arr.find((x) => x.plainLyrics) || null;
        }
      }
    } catch {}
  }

  let payload;
  if (!best) {
    payload = { found: false, source: "LRCLIB", isSynced: false, lines: [] };
  } else if (best.syncedLyrics) {
    const lines = parseLrcText(best.syncedLyrics);
    payload = {
      found: lines.length > 0,
      source: "LRCLIB",
      isSynced: true,
      trackName: best.trackName || cleanTitle,
      artistName: best.artistName || cleanArtist,
      lines,
    };
  } else {
    const lines = String(best.plainLyrics || "")
      .split(/\r?\n/)
      .map((t) => t.trim())
      .filter(Boolean)
      .map((text) => ({ time: -1, text }));
    payload = {
      found: lines.length > 0,
      source: "LRCLIB",
      isSynced: false,
      trackName: best.trackName || cleanTitle,
      artistName: best.artistName || cleanArtist,
      lines,
    };
  }

  lyricsCache.set(cacheKey, { ts: Date.now(), payload });
  return payload;
}

function scanLocalMusicLibrary(dir, baseDir = dir, results = []) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return results;
  }

  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      scanLocalMusicLibrary(fullPath, baseDir, results);
      continue;
    }
    if (!entry.isFile()) continue;

    const ext = path.extname(entry.name).toLowerCase();
    if (!AUDIO_EXTENSIONS.has(ext)) continue;

    const relPath = path.relative(baseDir, fullPath).split(path.sep);
    const encodedUrl = "/music/" + relPath.map((seg) => encodeURIComponent(seg)).join("/");
    const baseName = entry.name.slice(0, -ext.length).replace(/[_]+/g, " ").trim();

    let artist = "PC Music Library";
    let title = baseName;
    const splitMatch = baseName.match(/^(.+?)\s+[-–—]\s+(.+)$/);
    if (splitMatch) {
      artist = splitMatch[1].trim();
      title = splitMatch[2].trim();
    } else if (relPath.length > 1) {
      artist = relPath[relPath.length - 2];
    }

    let mtimeMs = 0;
    let sizeBytes = 0;
    try {
      const st = fs.statSync(fullPath);
      mtimeMs = st.mtimeMs;
      sizeBytes = st.size;
    } catch {}

    results.push({
      id: `pc-${Buffer.from(relPath.join("/")).toString("base64url").slice(0, 20)}`,
      title,
      artist,
      album: "Local Music",
      mood: ext.replace(".", "").toUpperCase(),
      artwork: "",
      duration: 0,
      views: sizeBytes > 0 ? `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB` : "Local File",
      type: "file",
      source: "pc-library",
      url: encodedUrl,
      mtimeMs,
    });
  }

  results.sort((a, b) => (b.mtimeMs || 0) - (a.mtimeMs || 0));
  return results;
}

const YTM_SONGS_PARAMS = "EgWKAQIIAWoMEAMQBBAJEAoQBRAV";
const YTM_VIDEOS_PARAMS = "EgWKAQIQAWoMEAMQBBAJEAoQBRAV";
const YTM_ARTISTS_PARAMS = "EgWKAQIgAWoMEAMQBBAJEAoQBRAV";
const YTM_ALBUMS_PARAMS = "EgWKAQIYAWoMEAMQBBAJEAoQBRAV";

const YTM_HEADERS = {
  "Content-Type": "application/json",
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "Accept-Language": "en-US,en;q=0.9",
  Origin: "https://music.youtube.com",
  Referer: "https://music.youtube.com/",
};

const YTM_CONTEXT = {
  client: {
    clientName: "WEB_REMIX",
    clientVersion: "1.20250219.01.00",
    hl: "en",
    gl: "ID",
  },
};

function upgradeYtmThumbnail(url, videoId = "", mode = "square") {
  if (typeof url === "string" && url.includes("googleusercontent.com")) {
    if (mode === "banner") {
      return url.replace(/=w\d+-h\d+[^&]*/i, "=w1600-h660-p-l90-rj");
    }
    if (mode === "avatar") {
      return url.replace(/=w\d+-h\d+[^&]*/i, "=w544-h544-p-l90-rj");
    }
    return url.replace(/=w\d+-h\d+[^&]*/i, "=w544-h544-l90-rj");
  }
  if (typeof url === "string" && url.startsWith("https://")) return url;
  return videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : "";
}

async function ytmPost(endpoint, body, timeoutMs = 12000) {
  const resp = await fetch(`https://music.youtube.com/youtubei/v1/${endpoint}?prettyPrint=false`, {
    method: "POST",
    headers: YTM_HEADERS,
    body: JSON.stringify({ context: YTM_CONTEXT, ...body }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!resp.ok) {
    throw new Error(`YouTube Music ${endpoint} responded with ${resp.status}`);
  }
  return resp.json();
}

function collectYtmNodes(root, key, max = 60) {
  const out = [];
  const stack = [root];
  while (stack.length > 0 && out.length < max) {
    const node = stack.pop();
    if (!node || typeof node !== "object") continue;
    if (node[key]) {
      out.push(node[key]);
      continue;
    }
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
    } else {
      const vals = Object.values(node);
      for (let i = vals.length - 1; i >= 0; i--) {
        if (vals[i] && typeof vals[i] === "object") stack.push(vals[i]);
      }
    }
  }
  return out;
}

function runsText(obj) {
  return (obj?.runs || []).map((r) => r?.text || "").join("").trim();
}

async function fetchYouTubeMusicCategory(query, params, limit, isVideoCategory) {
  const resp = await fetch("https://music.youtube.com/youtubei/v1/search?prettyPrint=false", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      "Accept-Language": "en-US,en;q=0.9",
      Origin: "https://music.youtube.com",
      Referer: "https://music.youtube.com/",
    },
    body: JSON.stringify({
      context: {
        client: {
          clientName: "WEB_REMIX",
          clientVersion: "1.20250219.01.00",
          hl: "en",
          gl: "ID",
        },
      },
      query,
      params,
    }),
    signal: AbortSignal.timeout(12000),
  });

  if (!resp.ok) {
    throw new Error(`YouTube Music search responded with ${resp.status}`);
  }

  const data = await resp.json();
  const renderers = [];
  const stack = [data];
  while (stack.length > 0 && renderers.length < limit * 3) {
    const node = stack.pop();
    if (!node || typeof node !== "object") continue;
    if (node.musicResponsiveListItemRenderer) {
      renderers.push(node.musicResponsiveListItemRenderer);
      continue;
    }
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
    } else {
      const vals = Object.values(node);
      for (let i = vals.length - 1; i >= 0; i--) {
        if (vals[i] && typeof vals[i] === "object") stack.push(vals[i]);
      }
    }
  }

  const wantsLongMix = /\b(mix|album|hour|jam|nonstop|medley|concert|set|podcast)\b/i.test(query);
  const seen = new Set();
  const items = [];

  for (const m of renderers) {
    const videoId =
      m.playlistItemData?.videoId ||
      m.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId ||
      "";
    if (!videoId || seen.has(videoId)) continue;

    const cols = m.flexColumns || [];
    const title = (cols[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [])
      .map((r) => r.text)
      .join("")
      .trim();
    if (!title) continue;

    const subRuns = cols[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
    const artists = [];
    let artistId = "";
    let album = "";
    let albumId = "";
    let durationText = "";
    let views = "";
    const fallbackChunks = [];

    for (const run of subRuns) {
      const txt = String(run?.text || "").trim();
      if (!txt || txt === "•" || txt === "," || txt === "&") continue;
      const browseEp = run?.navigationEndpoint?.browseEndpoint;
      const pageType =
        browseEp?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType ||
        "";

      if (pageType === "MUSIC_PAGE_TYPE_ARTIST" || pageType === "MUSIC_PAGE_TYPE_USER_CHANNEL") {
        artists.push(txt);
        if (!artistId && browseEp?.browseId) artistId = browseEp.browseId;
      } else if (pageType === "MUSIC_PAGE_TYPE_ALBUM") {
        album = txt;
        if (!albumId && browseEp?.browseId) albumId = browseEp.browseId;
      } else if (/^\d{1,2}:\d{2}(?::\d{2})?$/.test(txt)) {
        durationText = txt;
      } else if (/\b(views?|plays?)\b/i.test(txt)) {
        views = txt;
      } else if (!/^(song|video|single|ep|album)$/i.test(txt)) {
        fallbackChunks.push(txt);
      }
    }

    const durationSec = parseDurationText(durationText);
    if (durationSec > 0 && durationSec < 40) continue;
    if (!wantsLongMix && durationSec > 1800) continue;

    const artist = artists.length > 0 ? artists.join(", ") : fallbackChunks[0] || "YouTube Music";
    const thumbs = m.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
    const rawThumb = thumbs[thumbs.length - 1]?.url || "";
    const artwork = upgradeYtmThumbnail(rawThumb, videoId);

    seen.add(videoId);
    items.push({
      id: `yt-${videoId}`,
      videoId,
      title,
      artist,
      artistId,
      album: album || views || "YouTube Music",
      albumId,
      mood: isVideoCategory ? "Music Video" : "Song",
      artwork,
      duration: durationSec || 210,
      durationText: durationText || "3:30",
      views,
      type: "youtube",
      source: "youtube",
      catalog: "ytmusic",
    });

    if (items.length >= limit * 2) break;
  }

  return items;
}

async function searchYouTube(rawQuery, limit = 16, mode = "songs") {
  const query = rawQuery.trim();
  const cacheKey = `ytm::${mode}::${query.toLowerCase()}::${limit}`;
  const cached = searchCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return cached.items;
  }

  const seen = new Set();
  const items = [];
  const pushUnique = (list) => {
    for (const item of list) {
      if (!item?.videoId || seen.has(item.videoId)) continue;
      seen.add(item.videoId);
      items.push(item);
    }
  };

  if (mode === "videos") {
    pushUnique(await fetchYouTubeMusicCategory(query, YTM_VIDEOS_PARAMS, limit, true));
  } else {
    pushUnique(await fetchYouTubeMusicCategory(query, YTM_SONGS_PARAMS, limit, false));
    // Supplement strictly from YouTube Music Videos only if Songs had very few results
    if (items.length < Math.min(4, limit)) {
      try {
        pushUnique(await fetchYouTubeMusicCategory(query, YTM_VIDEOS_PARAMS, limit, true));
      } catch {}
    }
  }

  const finalItems = items.slice(0, limit);
  if (finalItems.length > 0) {
    if (searchCache.size > 300) {
      const oldest = searchCache.keys().next().value;
      if (oldest) searchCache.delete(oldest);
    }
    searchCache.set(cacheKey, { ts: Date.now(), items: finalItems });
  }
  return finalItems;
}

async function handleApiYouTubeSearch(reqUrl, res) {
  const query = (reqUrl.searchParams.get("q") || "").trim();
  const limit = Math.min(20, Math.max(4, Number(reqUrl.searchParams.get("limit")) || 14));

  if (!query) {
    sendJson(res, 200, { query: "", results: [] });
    return;
  }

  try {
    const results = await searchYouTube(query, limit);
    sendJson(res, 200, { query, results });
  } catch {
    sendJson(res, 502, {
      error: "Search is temporarily unavailable. Please try again.",
      results: [],
    });
  }
}

async function searchYouTubeArtists(rawQuery, limit = 8) {
  const query = rawQuery.trim();
  if (!query) return [];
  const cacheKey = `ytm-art::${query.toLowerCase()}::${limit}`;
  const cached = searchCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) return cached.items;

  const data = await ytmPost("search", { query, params: YTM_ARTISTS_PARAMS });
  const renderers = collectYtmNodes(data, "musicResponsiveListItemRenderer", limit * 2);
  const seen = new Set();
  const items = [];

  for (const m of renderers) {
    const browseId = m.navigationEndpoint?.browseEndpoint?.browseId || "";
    if (!browseId || !browseId.startsWith("UC") || seen.has(browseId)) continue;
    const cols = m.flexColumns || [];
    const name = runsText(cols[0]?.musicResponsiveListItemFlexColumnRenderer?.text);
    if (!name) continue;
    const subtitle = runsText(cols[1]?.musicResponsiveListItemFlexColumnRenderer?.text) || "Artist";
    const thumbs = m.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
    const rawThumb = thumbs[thumbs.length - 1]?.url || "";
    seen.add(browseId);
    items.push({
      id: browseId,
      browseId,
      name,
      subtitle: subtitle.replace(/^Artist\s*•\s*/i, "").trim() || "Artist",
      artwork: upgradeYtmThumbnail(rawThumb, "", "avatar"),
    });
    if (items.length >= limit) break;
  }

  if (items.length > 0) searchCache.set(cacheKey, { ts: Date.now(), items });
  return items;
}

async function searchYouTubeAlbums(rawQuery, limit = 10) {
  const query = rawQuery.trim();
  if (!query) return [];
  const cacheKey = `ytm-alb::${query.toLowerCase()}::${limit}`;
  const cached = searchCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) return cached.items;

  const data = await ytmPost("search", { query, params: YTM_ALBUMS_PARAMS });
  const renderers = collectYtmNodes(data, "musicResponsiveListItemRenderer", limit * 2);
  const seen = new Set();
  const items = [];

  for (const m of renderers) {
    const browseId = m.navigationEndpoint?.browseEndpoint?.browseId || "";
    if (!browseId || !browseId.startsWith("MPREb_") || seen.has(browseId)) continue;
    const cols = m.flexColumns || [];
    const title = runsText(cols[0]?.musicResponsiveListItemFlexColumnRenderer?.text);
    if (!title) continue;
    const subRuns = cols[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
    const subtitle = subRuns.map((r) => r.text).join("").trim();
    let albumType = "Album";
    let artist = "";
    let artistId = "";
    let year = "";
    for (const run of subRuns) {
      const txt = String(run?.text || "").trim();
      if (!txt || txt === "•") continue;
      const pt = run?.navigationEndpoint?.browseEndpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType || "";
      if (/^(Album|Single|EP)$/i.test(txt)) {
        albumType = txt;
      } else if (/^\d{4}$/.test(txt)) {
        year = txt;
      } else if (pt === "MUSIC_PAGE_TYPE_ARTIST" || !artist) {
        if (!artist) artist = txt;
        if (!artistId && run?.navigationEndpoint?.browseEndpoint?.browseId) {
          artistId = run.navigationEndpoint.browseEndpoint.browseId;
        }
      }
    }
    const thumbs = m.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
    const rawThumb = thumbs[thumbs.length - 1]?.url || "";
    seen.add(browseId);
    items.push({
      id: browseId,
      browseId,
      title,
      artist: artist || "Artist",
      artistId,
      year,
      albumType,
      subtitle: subtitle || `${albumType}${year ? ` · ${year}` : ""}`,
      artwork: upgradeYtmThumbnail(rawThumb, "", "square"),
    });
    if (items.length >= limit) break;
  }

  if (items.length > 0) searchCache.set(cacheKey, { ts: Date.now(), items });
  return items;
}

async function fetchArtistProfile(browseId, fallbackName = "") {
  let id = String(browseId || "").trim();
  if (!id && fallbackName) {
    const hits = await searchYouTubeArtists(fallbackName, 3);
    id = hits[0]?.browseId || "";
  }
  if (!id || !/^[A-Za-z0-9_-]{8,40}$/.test(id)) {
    return null;
  }

  const cached = artistCache.get(id);
  if (cached && Date.now() - cached.ts < BROWSE_TTL_MS) {
    return cached.payload;
  }

  const data = await ytmPost("browse", { browseId: id });
  const header =
    data.header?.musicImmersiveHeaderRenderer ||
    data.header?.musicVisualHeaderRenderer ||
    data.header?.musicHeaderRenderer ||
    {};

  const name = runsText(header.title) || fallbackName || "Artist";
  const description = runsText(header.description) || "";
  const subBtn = header.subscriptionButton?.subscribeButtonRenderer || {};
  const subscribers = runsText(subBtn.subscriberCountText) || runsText(subBtn.longSubscriberCountText) || "";
  const monthlyListeners = runsText(header.monthlyListenerCount) || "";
  const headerThumbs = header.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
  const rawHeaderThumb = headerThumbs[headerThumbs.length - 1]?.url || "";
  const banner = upgradeYtmThumbnail(rawHeaderThumb, "", "banner");
  const avatar = upgradeYtmThumbnail(rawHeaderThumb, "", "avatar");
  const radioId = header.startRadioButton?.buttonRenderer?.navigationEndpoint?.watchEndpoint?.playlistId || "";
  const shuffleId = header.playButton?.buttonRenderer?.navigationEndpoint?.watchEndpoint?.playlistId || "";

  // Top songs from musicShelfRenderer
  const topSongs = [];
  const seenSongVids = new Set();
  const shelves = collectYtmNodes(data, "musicShelfRenderer", 4);
  for (const shelf of shelves) {
    const items = shelf.contents || [];
    for (const wrap of items) {
      const m = wrap.musicResponsiveListItemRenderer;
      if (!m) continue;
      const videoId =
        m.playlistItemData?.videoId ||
        m.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId ||
        "";
      if (!videoId || seenSongVids.has(videoId)) continue;
      const cols = m.flexColumns || [];
      const title = runsText(cols[0]?.musicResponsiveListItemFlexColumnRenderer?.text);
      if (!title) continue;

      let songArtist = name;
      let album = "";
      let albumId = "";
      let views = "";
      let durationText = "";

      for (let c = 1; c < cols.length; c++) {
        const runs = cols[c]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
        for (const run of runs) {
          const txt = String(run?.text || "").trim();
          if (!txt || txt === "•" || txt === ",") continue;
          const pt = run?.navigationEndpoint?.browseEndpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType || "";
          if (pt === "MUSIC_PAGE_TYPE_ALBUM") {
            album = txt;
            if (!albumId && run?.navigationEndpoint?.browseEndpoint?.browseId) albumId = run.navigationEndpoint.browseEndpoint.browseId;
          } else if (/\b(plays?|views?)\b/i.test(txt)) {
            views = txt;
          } else if (/^\d{1,2}:\d{2}(?::\d{2})?$/.test(txt)) {
            durationText = txt;
          }
        }
      }
      const fixedCols = m.fixedColumns || [];
      for (const fc of fixedCols) {
        const txt = runsText(fc?.musicResponsiveListItemFixedColumnRenderer?.text);
        if (/^\d{1,2}:\d{2}(?::\d{2})?$/.test(txt)) durationText = txt;
      }

      const thumbs = m.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
      const rawThumb = thumbs[thumbs.length - 1]?.url || "";
      seenSongVids.add(videoId);
      topSongs.push({
        id: `yt-${videoId}`,
        videoId,
        title,
        artist: songArtist,
        artistId: id,
        album: album || name,
        albumId,
        mood: "Song",
        artwork: upgradeYtmThumbnail(rawThumb, videoId),
        duration: parseDurationText(durationText) || 0,
        durationText: durationText || "",
        views,
        type: "youtube",
        source: "youtube",
        catalog: "ytmusic",
      });
    }
    if (topSongs.length > 0) break;
  }

  // If topSongs had <= 5 items, supplement gently from YTM Songs search so Artist Page feels rich
  if (topSongs.length < 10) {
    try {
      const more = await searchYouTube(name, 10, "songs");
      for (const t of more) {
        if (!t.videoId || seenSongVids.has(t.videoId)) continue;
        if (!t.artist.toLowerCase().includes(name.toLowerCase().split(" ")[0])) continue;
        seenSongVids.add(t.videoId);
        topSongs.push({ ...t, artistId: t.artistId || id });
        if (topSongs.length >= 10) break;
      }
    } catch {}
  }

  // Carousels: Albums, Singles & EPs, Related Artists
  const albums = [];
  const singles = [];
  const relatedArtists = [];
  const carousels = collectYtmNodes(data, "musicCarouselShelfRenderer", 12);

  for (const c of carousels) {
    const shelfTitle = runsText(c.header?.musicCarouselShelfBasicHeaderRenderer?.title).toLowerCase();
    const contents = c.contents || [];
    for (const item of contents) {
      const r = item.musicTwoRowItemRenderer;
      if (!r) continue;
      const bId = r.navigationEndpoint?.browseEndpoint?.browseId || "";
      const pt = r.navigationEndpoint?.browseEndpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType || "";
      const itemTitle = runsText(r.title);
      const itemSub = runsText(r.subtitle);
      const thumbs = r.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
      const rawThumb = thumbs[thumbs.length - 1]?.url || "";
      if (!bId || !itemTitle) continue;

      if (shelfTitle.includes("album") && pt === "MUSIC_PAGE_TYPE_ALBUM") {
        const yearMatch = itemSub.match(/\b(19\d{2}|20\d{2})\b/);
        albums.push({
          id: bId,
          browseId: bId,
          title: itemTitle,
          artist: name,
          artistId: id,
          year: yearMatch ? yearMatch[1] : "",
          albumType: "Album",
          subtitle: itemSub || "Album",
          artwork: upgradeYtmThumbnail(rawThumb, "", "square"),
        });
      } else if ((shelfTitle.includes("single") || shelfTitle.includes("ep")) && pt === "MUSIC_PAGE_TYPE_ALBUM") {
        const yearMatch = itemSub.match(/\b(19\d{2}|20\d{2})\b/);
        singles.push({
          id: bId,
          browseId: bId,
          title: itemTitle,
          artist: name,
          artistId: id,
          year: yearMatch ? yearMatch[1] : "",
          albumType: itemSub.includes("EP") ? "EP" : "Single",
          subtitle: itemSub || "Single",
          artwork: upgradeYtmThumbnail(rawThumb, "", "square"),
        });
      } else if ((shelfTitle.includes("fans") || shelfTitle.includes("similar") || shelfTitle.includes("related")) && pt === "MUSIC_PAGE_TYPE_ARTIST") {
        relatedArtists.push({
          id: bId,
          browseId: bId,
          name: itemTitle,
          subtitle: itemSub || "Artist",
          artwork: upgradeYtmThumbnail(rawThumb, "", "avatar"),
        });
      }
    }
  }

  const payload = {
    id,
    browseId: id,
    name,
    description: description.slice(0, 420),
    subscribers,
    monthlyListeners: monthlyListeners || (subscribers ? `${subscribers} subscribers` : "Verified Artist"),
    banner,
    avatar,
    radioId,
    shuffleId,
    topSongs: topSongs.slice(0, 12),
    albums: albums.slice(0, 14),
    singles: singles.slice(0, 14),
    relatedArtists: relatedArtists.slice(0, 10),
  };

  if (artistCache.size > 100) {
    const oldest = artistCache.keys().next().value;
    if (oldest) artistCache.delete(oldest);
  }
  artistCache.set(id, { ts: Date.now(), payload });
  return payload;
}

async function fetchAlbumDetail(browseId) {
  const id = String(browseId || "").trim();
  if (!id || !/^[A-Za-z0-9_-]{8,50}$/.test(id)) return null;

  const cached = albumCache.get(id);
  if (cached && Date.now() - cached.ts < BROWSE_TTL_MS) {
    return cached.payload;
  }

  const data = await ytmPost("browse", { browseId: id });
  const header =
    collectYtmNodes(data, "musicResponsiveHeaderRenderer", 1)[0] ||
    collectYtmNodes(data, "musicDetailHeaderRenderer", 1)[0] ||
    {};

  const title = runsText(header.title) || "Album";
  const subtitle = runsText(header.subtitle) || "Album";
  const meta = runsText(header.secondSubtitle) || "";
  const yearMatch = subtitle.match(/\b(19\d{2}|20\d{2})\b/);
  const year = yearMatch ? yearMatch[1] : "";

  const strapRuns = header.straplineTextOne?.runs || header.subtitle?.runs || [];
  let artist = "";
  let artistId = "";
  for (const run of strapRuns) {
    const txt = String(run?.text || "").trim();
    if (!txt || txt === "•" || /^(Album|Single|EP|\d{4})$/i.test(txt)) continue;
    if (!artist) artist = txt;
    if (!artistId && run?.navigationEndpoint?.browseEndpoint?.browseId) {
      artistId = run.navigationEndpoint.browseEndpoint.browseId;
    }
  }
  if (!artist) artist = "Artist";

  const thumbs = header.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
  const rawThumb = thumbs[thumbs.length - 1]?.url || "";
  const artwork = upgradeYtmThumbnail(rawThumb, "", "square");

  const rows = collectYtmNodes(data, "musicResponsiveListItemRenderer", 60);
  const tracks = [];
  const seen = new Set();

  rows.forEach((m, idx) => {
    const videoId =
      m.playlistItemData?.videoId ||
      m.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId ||
      "";
    if (!videoId || seen.has(videoId)) return;
    const cols = m.flexColumns || [];
    const trackTitle = runsText(cols[0]?.musicResponsiveListItemFlexColumnRenderer?.text);
    if (!trackTitle) return;

    let trackArtist = artist;
    let views = "";
    let durationText = "";
    for (let c = 1; c < cols.length; c++) {
      const txt = runsText(cols[c]?.musicResponsiveListItemFlexColumnRenderer?.text);
      if (!txt) continue;
      if (/\b(plays?|views?)\b/i.test(txt)) views = txt;
      else if (/^\d{1,2}:\d{2}(?::\d{2})?$/.test(txt)) durationText = txt;
      else if (c === 1 && txt.length < 80) trackArtist = txt;
    }
    for (const fc of m.fixedColumns || []) {
      const txt = runsText(fc?.musicResponsiveListItemFixedColumnRenderer?.text);
      if (/^\d{1,2}:\d{2}(?::\d{2})?$/.test(txt)) durationText = txt;
    }
    const numStr = runsText(m.index);
    const trackNumber = Number.parseInt(numStr, 10) || tracks.length + 1;

    seen.add(videoId);
    tracks.push({
      id: `yt-${videoId}`,
      videoId,
      trackNumber,
      title: trackTitle,
      artist: trackArtist,
      artistId,
      album: title,
      albumId: id,
      mood: "Album Track",
      artwork: artwork || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      duration: parseDurationText(durationText) || 210,
      durationText: durationText || "3:30",
      views,
      type: "youtube",
      source: "youtube",
      catalog: "ytmusic",
    });
  });

  const payload = {
    id,
    browseId: id,
    title,
    artist,
    artistId,
    year,
    subtitle,
    meta: meta || `${tracks.length} songs`,
    artwork,
    tracks,
  };

  if (albumCache.size > 120) {
    const oldest = albumCache.keys().next().value;
    if (oldest) albumCache.delete(oldest);
  }
  albumCache.set(id, { ts: Date.now(), payload });
  return payload;
}

async function fetchRadioStation({ videoId = "", playlistId = "", artist = "", title = "" }) {
  const cleanVid = String(videoId || "").trim();
  let cleanPl = String(playlistId || "").trim();
  const cleanArtist = String(artist || "").trim();
  const cacheKey = `radio::${cleanPl || cleanVid || cleanArtist.toLowerCase()}`;

  const cached = radioCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < RADIO_TTL_MS) {
    return cached.payload;
  }

  let seedVid = cleanVid;
  let cover = "";
  let artistId = "";

  // Resolve artist -> radioId or top track videoId
  if (!cleanPl && !seedVid && cleanArtist) {
    try {
      const prof = await fetchArtistProfile("", cleanArtist);
      if (prof) {
        artistId = prof.id;
        cover = prof.avatar || prof.banner || "";
        if (prof.radioId) cleanPl = prof.radioId;
        if (prof.topSongs?.[0]?.videoId) seedVid = prof.topSongs[0].videoId;
      }
    } catch {}
    if (!seedVid && !cleanPl) {
      const hits = await searchYouTube(cleanArtist, 4, "songs");
      if (hits[0]) {
        seedVid = hits[0].videoId;
        cover = cover || hits[0].artwork;
        artistId = artistId || hits[0].artistId || "";
      }
    }
  }

  if (!cleanPl && seedVid) {
    cleanPl = `RDAMVM${seedVid}`;
  }

  const tracks = [];
  const seen = new Set();

  if (cleanPl) {
    try {
      const body = { playlistId: cleanPl, isAudioOnly: true };
      if (seedVid) body.videoId = seedVid;
      const data = await ytmPost("next", body, 12000);
      const panels = collectYtmNodes(data, "playlistPanelVideoRenderer", 35);
      for (const p of panels) {
        const vid = p.videoId || "";
        if (!vid || seen.has(vid)) continue;
        const trTitle = runsText(p.title);
        if (!trTitle) continue;
        const byRuns = p.longBylineText?.runs || p.shortBylineText?.runs || [];
        const artNames = [];
        let trArtistId = "";
        let trAlbum = "";
        let trAlbumId = "";
        for (const run of byRuns) {
          const txt = String(run?.text || "").trim();
          if (!txt || txt === "•" || txt === "," || txt === "&") continue;
          const pt = run?.navigationEndpoint?.browseEndpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType || "";
          if (pt === "MUSIC_PAGE_TYPE_ARTIST" || pt === "MUSIC_PAGE_TYPE_USER_CHANNEL") {
            artNames.push(txt);
            if (!trArtistId && run?.navigationEndpoint?.browseEndpoint?.browseId) trArtistId = run.navigationEndpoint.browseEndpoint.browseId;
          } else if (pt === "MUSIC_PAGE_TYPE_ALBUM") {
            trAlbum = txt;
            if (!trAlbumId && run?.navigationEndpoint?.browseEndpoint?.browseId) trAlbumId = run.navigationEndpoint.browseEndpoint.browseId;
          }
        }
        const trArtist = artNames.length > 0 ? artNames.join(", ") : runsText(p.shortBylineText) || cleanArtist || "YouTube Music";
        const durText = runsText(p.lengthText);
        const durSec = parseDurationText(durText) || 210;
        if (durSec < 40 || durSec > 1200) continue;
        const thumbs = p.thumbnail?.thumbnails || [];
        const rawThumb = thumbs[thumbs.length - 1]?.url || "";
        seen.add(vid);
        tracks.push({
          id: `yt-${vid}`,
          videoId: vid,
          title: trTitle,
          artist: trArtist,
          artistId: trArtistId,
          album: trAlbum || "Radio Station",
          albumId: trAlbumId,
          mood: "Radio",
          artwork: upgradeYtmThumbnail(rawThumb, vid),
          duration: durSec,
          durationText: durText || "3:30",
          type: "youtube",
          source: "youtube",
          catalog: "ytmusic",
        });
        if (tracks.length >= 25) break;
      }
    } catch {}
  }

  // Fallback supplement if radio returned few items
  if (tracks.length < 8 && cleanArtist) {
    try {
      const more = await searchYouTube(`${cleanArtist} radio mix`, 14, "songs");
      for (const t of more) {
        if (!t.videoId || seen.has(t.videoId)) continue;
        seen.add(t.videoId);
        tracks.push(t);
      }
    } catch {}
  }

  const featuredArtists = [...new Set(tracks.map((t) => String(t.artist || "").split(",")[0].trim()).filter(Boolean))].slice(0, 4);
  const stationTitle = title || (cleanArtist ? `${cleanArtist} Radio` : "Recommended Station");
  const payload = {
    title: stationTitle,
    subtitle: featuredArtists.length > 0 ? `With ${featuredArtists.join(", ")} and more` : "Endless music station",
    seedArtist: cleanArtist,
    artistId,
    playlistId: cleanPl,
    cover: cover || tracks[0]?.artwork || "",
    tracks,
  };

  if (tracks.length > 0) {
    if (radioCache.size > 100) {
      const oldest = radioCache.keys().next().value;
      if (oldest) radioCache.delete(oldest);
    }
    radioCache.set(cacheKey, { ts: Date.now(), payload });
  }
  return payload;
}

async function buildMixCollection(mixId, title, artistsList) {
  const cleanArtists = artistsList.map((s) => s.trim()).filter(Boolean).slice(0, 5);
  const cacheKey = `mix::${mixId || title}::${cleanArtists.join("|").toLowerCase()}`;
  const cached = mixCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < RADIO_TTL_MS) {
    return cached.payload;
  }

  const buckets = await Promise.all(
    cleanArtists.map(async (a) => {
      try {
        const prof = await fetchArtistProfile("", a);
        if (prof?.topSongs?.length >= 3) return prof.topSongs;
      } catch {}
      const raw = await searchYouTube(a, 6, "songs").catch(() => []);
      const key = a.toLowerCase().replace(/^\./, "").split(/\s+/)[0];
      const filtered = raw.filter((t) => String(t.artist || "").toLowerCase().includes(key));
      return filtered.length >= 2 ? filtered : raw;
    })
  );

  // Interleave tracks across artists so the mix feels balanced like Spotify Daily Mix!
  const seen = new Set();
  const tracks = [];
  const maxDepth = 6;
  for (let depth = 0; depth < maxDepth; depth++) {
    for (const list of buckets) {
      const t = list[depth];
      if (!t || !t.videoId || seen.has(t.videoId)) continue;
      seen.add(t.videoId);
      tracks.push(t);
    }
    if (tracks.length >= 22) break;
  }

  const payload = {
    id: mixId || `mix-${Date.now()}`,
    title: title || "Top Mix",
    subtitle: cleanArtists.join(", ") + " and more",
    cover: tracks[0]?.artwork || "",
    covers: tracks.slice(0, 4).map((t) => t.artwork).filter(Boolean),
    tracks,
  };

  if (tracks.length > 0) {
    if (mixCache.size > 60) {
      const oldest = mixCache.keys().next().value;
      if (oldest) mixCache.delete(oldest);
    }
    mixCache.set(cacheKey, { ts: Date.now(), payload });
  }
  return payload;
}

const DISCOVER_TOP_MIXES_SPEC = [
  { id: "mix-indo-indie", title: "Indo Indie Mix", tag: "MIX 01", accent: "#f43f5e", bg: "linear-gradient(145deg, #fb7185, #881337)", artists: ["Hindia", "Bernadya", ".Feast", "Perunggu"] },
  { id: "mix-global-pop", title: "Pop Mix", tag: "MIX 02", accent: "#38bdf8", bg: "linear-gradient(145deg, #38bdf8, #1e3a8a)", artists: ["The Weeknd", "Billie Eilish", "Sabrina Carpenter", "Bruno Mars"] },
  { id: "mix-galau", title: "Galau & Ballad Mix", tag: "MIX 03", accent: "#a855f7", bg: "linear-gradient(145deg, #c084fc, #4c1d95)", artists: ["Tulus", "Mahalini", "Nadin Amizah", "Lyodra"] },
  { id: "mix-rnb", title: "Late Night R&B Mix", tag: "MIX 04", accent: "#f59e0b", bg: "linear-gradient(145deg, #fbbf24, #78350f)", artists: ["NIKI", "SZA", "Frank Ocean", "Daniel Caesar"] },
  { id: "mix-chill", title: "Chill & Jazz Mix", tag: "MIX 05", accent: "#10b981", bg: "linear-gradient(145deg, #34d399, #064e3b)", artists: ["Laufey", "Wave to Earth", "Clairo", "Pamungkas"] },
  { id: "mix-throwback", title: "2010s Throwback Mix", tag: "MIX 06", accent: "#ec4899", bg: "linear-gradient(145deg, #f472b6, #831843)", artists: ["Coldplay", "Arctic Monkeys", "Maroon 5", "Ed Sheeran"] },
];

const DISCOVER_POPULAR_RADIO_SPEC = [
  { id: "radio-hindia", artist: "Hindia", title: "Hindia Radio", subtitle: "With .Feast, Perunggu, Bernadya and more", accent: "#fb7185", bg: "linear-gradient(155deg, #fda4af 0%, #be123c 100%)" },
  { id: "radio-tulus", artist: "Tulus", title: "Tulus Radio", subtitle: "With Raisa, Yura Yunita, Sal Priadi and more", accent: "#34d399", bg: "linear-gradient(155deg, #6ee7b7 0%, #047857 100%)" },
  { id: "radio-weeknd", artist: "The Weeknd", title: "The Weeknd Radio", subtitle: "With SZA, Drake, Travis Scott, Ariana Grande", accent: "#f59e0b", bg: "linear-gradient(155deg, #fcd34d 0%, #b45309 100%)" },
  { id: "radio-bernadya", artist: "Bernadya", title: "Bernadya Radio", subtitle: "With Nadin Amizah, Mahalini, Feby Putri and more", accent: "#a78bfa", bg: "linear-gradient(155deg, #c4b5fd 0%, #5b21b6 100%)" },
  { id: "radio-niki", artist: "NIKI", title: "NIKI Radio", subtitle: "With Rich Brian, Joji, Keshi, Daniel Caesar", accent: "#38bdf8", bg: "linear-gradient(155deg, #7dd3fc 0%, #0369a1 100%)" },
  { id: "radio-billie", artist: "Billie Eilish", title: "Billie Eilish Radio", subtitle: "With Olivia Rodrigo, Lana Del Rey, Lorde and more", accent: "#a3e635", bg: "linear-gradient(155deg, #bef264 0%, #3f6212 100%)" },
];

const DISCOVER_RECOMMENDED_STATIONS_SPEC = [
  { id: "station-laufey", artist: "Laufey", title: "Laufey Radio", subtitle: "Dreamy jazz pop · Clairo, Mitski, Beabadoobee", accent: "#f472b6", bg: "linear-gradient(155deg, #fbcfe8 0%, #9d174d 100%)" },
  { id: "station-salpriadi", artist: "Sal Priadi", title: "Sal Priadi Radio", subtitle: "Poetic Indo pop · Nadin Amizah, Kunto Aji, Tulus", accent: "#fb923c", bg: "linear-gradient(155deg, #fed7aa 0%, #9a3412 100%)" },
  { id: "station-wavetoearth", artist: "wave to earth", title: "wave to earth Radio", subtitle: "Dreamy K-indie · keshi, Hyukoh, Colde, DPR IAN", accent: "#2dd4bf", bg: "linear-gradient(155deg, #99f6e4 0%, #115e59 100%)" },
  { id: "station-sza", artist: "SZA", title: "SZA Radio", subtitle: "Smooth R&B · Frank Ocean, Summer Walker, Kehlani", accent: "#60a5fa", bg: "linear-gradient(155deg, #bfdbfe 0%, #1d4ed8 100%)" },
  { id: "station-nadin", artist: "Nadin Amizah", title: "Nadin Amizah Radio", subtitle: "Warm folk ballad · Bernadya, Pamungkas, Hindia", accent: "#facc15", bg: "linear-gradient(155deg, #fef08a 0%, #854d0e 100%)" },
  { id: "station-bruno", artist: "Bruno Mars", title: "Bruno Mars Radio", subtitle: "Feel-good pop & funk · Anderson .Paak, Adele, Coldplay", accent: "#e879f9", bg: "linear-gradient(155deg, #f5d0fe 0%, #701a75 100%)" },
];

const DISCOVER_FEATURED_ARTISTS = [
  "Hindia",
  "Tulus",
  "Bernadya",
  "NIKI",
  "The Weeknd",
  "Billie Eilish",
  "Laufey",
  "Nadin Amizah",
];

async function buildDiscoverPayload() {
  if (discoverCache.payload && Date.now() - discoverCache.ts < DISCOVER_TTL_MS) {
    return discoverCache.payload;
  }
  if (discoverCache.inflight) return discoverCache.inflight;

  discoverCache.inflight = (async () => {
    // 1) Resolve featured artists + mix lead artists + radio artists in parallel
    const allArtistNames = [
      ...new Set([
        ...DISCOVER_FEATURED_ARTISTS,
        ...DISCOVER_TOP_MIXES_SPEC.map((m) => m.artists[0]),
        ...DISCOVER_POPULAR_RADIO_SPEC.map((r) => r.artist),
        ...DISCOVER_RECOMMENDED_STATIONS_SPEC.map((r) => r.artist),
      ]),
    ];

    const artistMap = new Map();
    await Promise.all(
      allArtistNames.map(async (name) => {
        try {
          const hits = await searchYouTubeArtists(name, 2);
          if (hits[0]) artistMap.set(name.toLowerCase(), hits[0]);
        } catch {}
      })
    );

    const popularArtists = DISCOVER_FEATURED_ARTISTS
      .map((name) => artistMap.get(name.toLowerCase()))
      .filter(Boolean);

    // 2) Fetch top real albums for featured artists in parallel!
    const albumPromises = popularArtists.slice(0, 6).map(async (art) => {
      try {
        const prof = await fetchArtistProfile(art.browseId, art.name);
        return (prof?.albums || []).slice(0, 2);
      } catch {
        return [];
      }
    });
    const albumBatches = await Promise.all(albumPromises);
    const seenAlbums = new Set();
    const popularAlbums = [];
    for (let d = 0; d < 2; d++) {
      for (const batch of albumBatches) {
        const alb = batch[d];
        if (!alb || seenAlbums.has(alb.browseId)) continue;
        seenAlbums.add(alb.browseId);
        popularAlbums.push(alb);
      }
    }

    // 3) Enrich Top Mixes with live covers from artist portraits / albums
    const topMixes = DISCOVER_TOP_MIXES_SPEC.map((spec) => {
      const leadArt = artistMap.get(spec.artists[0].toLowerCase());
      const secondArt = artistMap.get((spec.artists[1] || "").toLowerCase());
      return {
        ...spec,
        subtitle: `${spec.artists.slice(0, 3).join(", ")} and more`,
        artwork: leadArt?.artwork || secondArt?.artwork || "",
        secondaryArtwork: secondArt?.artwork || "",
      };
    });

    const popularRadio = DISCOVER_POPULAR_RADIO_SPEC.map((spec) => {
      const art = artistMap.get(spec.artist.toLowerCase());
      return {
        ...spec,
        artistId: art?.browseId || "",
        artwork: art?.artwork || "",
      };
    });

    const recommendedStations = DISCOVER_RECOMMENDED_STATIONS_SPEC.map((spec) => {
      const art = artistMap.get(spec.artist.toLowerCase());
      return {
        ...spec,
        artistId: art?.browseId || "",
        artwork: art?.artwork || "",
      };
    });

    const payload = {
      topMixes,
      recommendedStations,
      popularRadio,
      popularArtists,
      popularAlbums: popularAlbums.slice(0, 10),
    };

    discoverCache.payload = payload;
    discoverCache.ts = Date.now();
    return payload;
  })().finally(() => {
    discoverCache.inflight = null;
  });

  return discoverCache.inflight;
}

async function handleApiSearchCatalog(reqUrl, res) {
  const query = (reqUrl.searchParams.get("q") || "").trim();
  const limit = Math.min(18, Math.max(4, Number(reqUrl.searchParams.get("limit")) || 12));
  if (!query) {
    sendJson(res, 200, { query: "", songs: [], artists: [], albums: [] });
    return;
  }
  try {
    const [songs, artists, albums] = await Promise.all([
      searchYouTube(query, limit, "songs").catch(() => []),
      searchYouTubeArtists(query, 6).catch(() => []),
      searchYouTubeAlbums(query, 8).catch(() => []),
    ]);
    sendJson(res, 200, { query, songs, artists, albums });
  } catch {
    sendJson(res, 502, { error: "Catalog search unavailable", query, songs: [], artists: [], albums: [] });
  }
}

async function handleApiArtist(reqUrl, res) {
  const id = (reqUrl.searchParams.get("id") || "").trim();
  const name = (reqUrl.searchParams.get("name") || "").trim();
  if (!id && !name) {
    sendJson(res, 400, { error: "Artist id or name is required" });
    return;
  }
  try {
    const profile = await fetchArtistProfile(id, name);
    if (!profile) {
      sendJson(res, 404, { error: "Artist not found" });
      return;
    }
    sendJson(res, 200, profile);
  } catch {
    sendJson(res, 502, { error: "Failed to load artist profile" });
  }
}

async function handleApiAlbum(reqUrl, res) {
  const id = (reqUrl.searchParams.get("id") || "").trim();
  if (!id) {
    sendJson(res, 400, { error: "Album id is required" });
    return;
  }
  try {
    const album = await fetchAlbumDetail(id);
    if (!album) {
      sendJson(res, 404, { error: "Album not found" });
      return;
    }
    sendJson(res, 200, album);
  } catch {
    sendJson(res, 502, { error: "Failed to load album" });
  }
}

async function handleApiRadio(reqUrl, res) {
  const videoId = (reqUrl.searchParams.get("videoId") || "").trim();
  const playlistId = (reqUrl.searchParams.get("playlistId") || "").trim();
  const artist = (reqUrl.searchParams.get("artist") || "").trim();
  const title = (reqUrl.searchParams.get("title") || "").trim();
  if (!videoId && !playlistId && !artist) {
    sendJson(res, 400, { error: "Radio seed required" });
    return;
  }
  try {
    const station = await fetchRadioStation({ videoId, playlistId, artist, title });
    sendJson(res, 200, station);
  } catch {
    sendJson(res, 502, { error: "Failed to load radio station", tracks: [] });
  }
}

async function handleApiMix(reqUrl, res) {
  const id = (reqUrl.searchParams.get("id") || "").trim();
  const title = (reqUrl.searchParams.get("title") || "").trim();
  const artistsRaw = (reqUrl.searchParams.get("artists") || "").trim();
  const spec = DISCOVER_TOP_MIXES_SPEC.find((m) => m.id === id);
  const artistsList = artistsRaw
    ? artistsRaw.split(",").map((s) => s.trim()).filter(Boolean)
    : spec?.artists || [];
  if (artistsList.length === 0) {
    sendJson(res, 400, { error: "Mix artists required", tracks: [] });
    return;
  }
  try {
    const mix = await buildMixCollection(id || spec?.id, title || spec?.title || "Top Mix", artistsList);
    sendJson(res, 200, mix);
  } catch {
    sendJson(res, 502, { error: "Failed to build mix", tracks: [] });
  }
}

async function handleApiDiscover(_reqUrl, res) {
  try {
    const payload = await buildDiscoverPayload();
    sendJson(res, 200, payload);
  } catch {
    sendJson(res, 502, {
      error: "Failed to load discovery hub",
      topMixes: [],
      recommendedStations: [],
      popularRadio: [],
      popularArtists: [],
      popularAlbums: [],
    });
  }
}

async function handleApiLyrics(reqUrl, res) {
  const title = (reqUrl.searchParams.get("title") || "").trim();
  const artist = (reqUrl.searchParams.get("artist") || "").trim();
  const duration = Number(reqUrl.searchParams.get("duration")) || 0;
  try {
    const payload = await fetchLyricsFromLrclib(title, artist, duration);
    sendJson(res, 200, payload);
  } catch {
    sendJson(res, 200, { found: false, source: "LRCLIB", isSynced: false, lines: [] });
  }
}

const ALLOWED_SPOTIFY_HOSTS = new Set([
  "open.spotify.com",
  "play.spotify.com",
  "spotify.link",
  "spoti.fi",
  "spotify.app.link",
  "link.tospotify.com",
]);

function cleanSpotifyText(str) {
  return String(str || "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractSpotifyResource(raw) {
  let text = String(raw || "").trim();
  if (!text) return null;

  const uriMatch = text.match(/spotify:(?:user:[^:\s]+:)?(playlist|album|track|artist):([A-Za-z0-9]{10,40})/i);
  if (uriMatch) {
    return { type: uriMatch[1].toLowerCase(), id: uriMatch[2] };
  }

  // Extract URL even if pasted from Spotify mobile Share text ("Check out... https://open.spotify.com/...")
  const embeddedUrl = text.match(/https?:\/\/[^\s"'<>]+/i);
  if (embeddedUrl) {
    text = embeddedUrl[0].replace(/[),.!?]+$/, "");
  }

  let parsed;
  try {
    parsed = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_SPOTIFY_HOSTS.has(host)) return null;

  const pathMatch = parsed.pathname.match(
    /^\/(?:intl-[a-z0-9-]+\/)?(?:embed\/)?(?:user\/[^/]+\/)?(playlist|album|track|artist)\/([A-Za-z0-9]{10,40})(?:\/|$)/i
  );
  if (pathMatch) {
    return { type: pathMatch[1].toLowerCase(), id: pathMatch[2] };
  }

  if (host !== "open.spotify.com" && host !== "play.spotify.com") {
    return { shortUrl: parsed.toString() };
  }

  return null;
}

async function resolveSpotifyShortUrl(shortUrl) {
  let current = shortUrl;
  for (let hop = 0; hop < 5; hop++) {
    const parsed = new URL(current);
    if (!ALLOWED_SPOTIFY_HOSTS.has(parsed.hostname.toLowerCase())) {
      return null;
    }
    const direct = extractSpotifyResource(current);
    if (direct && direct.type && direct.id) return direct;

    const resp = await fetch(current, {
      method: "GET",
      redirect: "manual",
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      },
      signal: AbortSignal.timeout(8000),
    });

    const loc = resp.headers.get("location");
    if (loc) {
      const nextUrl = new URL(loc, current).toString();
      const hit = extractSpotifyResource(nextUrl);
      if (hit && hit.type && hit.id) return hit;
      current = nextUrl;
      continue;
    }

    const html = await resp.text();
    const linkMatch = html.match(
      /https:\/\/open\.spotify\.com\/(?:intl-[a-z0-9-]+\/)?(?:user\/[^/"']+\/)?(playlist|album|track|artist)\/([A-Za-z0-9]{10,40})/i
    );
    if (linkMatch) {
      return { type: linkMatch[1].toLowerCase(), id: linkMatch[2] };
    }
    break;
  }
  return null;
}

async function fetchSpotifyCollection(rawInput) {
  let resource = extractSpotifyResource(rawInput);
  if (!resource) {
    const err = new Error("INVALID_URL");
    err.code = "INVALID_URL";
    throw err;
  }

  if (resource.shortUrl) {
    resource = await resolveSpotifyShortUrl(resource.shortUrl);
    if (!resource || !resource.type || !resource.id) {
      const err = new Error("INVALID_URL");
      err.code = "INVALID_URL";
      throw err;
    }
  }

  const cacheKey = `${resource.type}:${resource.id}`;
  const cached = spotifyCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < SPOTIFY_TTL_MS) {
    return cached.payload;
  }

  const embedUrl = `https://open.spotify.com/embed/${resource.type}/${resource.id}`;
  const resp = await fetch(embedUrl, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      "Accept-Language": "en-US,en;q=0.9",
    },
    signal: AbortSignal.timeout(12000),
  });

  if (!resp.ok) {
    const err = new Error("NOT_FOUND");
    err.code = "NOT_FOUND";
    throw err;
  }

  const html = await resp.text();
  const nextDataMatch = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!nextDataMatch) {
    const err = new Error("NOT_FOUND");
    err.code = "NOT_FOUND";
    throw err;
  }

  const parsed = JSON.parse(nextDataMatch[1]);
  const entity = parsed?.props?.pageProps?.state?.data?.entity;
  if (!entity || !entity.name) {
    const err = new Error("NOT_FOUND");
    err.code = "NOT_FOUND";
    throw err;
  }

  const coverSources =
    entity.coverArt?.sources ||
    entity.visualIdentity?.image ||
    [];
  const sortedCovers = [...coverSources]
    .filter((s) => s && typeof s.url === "string")
    .sort((a, b) => (Number(b.width || b.maxWidth || 0) - Number(a.width || a.maxWidth || 0)));
  const cover = sortedCovers[0]?.url || "";

  let tracks = [];
  if (resource.type === "track") {
    const artistNames = Array.isArray(entity.artists)
      ? entity.artists.map((a) => cleanSpotifyText(a.name)).filter(Boolean).join(", ")
      : cleanSpotifyText(entity.subtitle);
    tracks = [
      {
        spotifyUri: entity.uri || `spotify:track:${resource.id}`,
        title: cleanSpotifyText(entity.name),
        artist: artistNames || "Spotify",
        duration: Math.round((Number(entity.duration) || 0) / 1000),
      },
    ];
  } else if (Array.isArray(entity.trackList)) {
    tracks = entity.trackList
      .map((item) => {
        const title = cleanSpotifyText(item?.title);
        const artist = cleanSpotifyText(item?.subtitle) || cleanSpotifyText(entity.subtitle) || "Spotify";
        if (!title) return null;
        return {
          spotifyUri: item?.uri || "",
          title,
          artist,
          duration: Math.round((Number(item?.duration) || 0) / 1000),
        };
      })
      .filter(Boolean);
  }

  if (tracks.length === 0) {
    const err = new Error("EMPTY_PLAYLIST");
    err.code = "EMPTY_PLAYLIST";
    throw err;
  }

  const creator =
    cleanSpotifyText(entity.subtitle) ||
    (Array.isArray(entity.artists)
      ? entity.artists.map((a) => cleanSpotifyText(a.name)).filter(Boolean).join(", ")
      : "Spotify");

  const payload = {
    type: resource.type,
    id: resource.id,
    url: `https://open.spotify.com/${resource.type}/${resource.id}`,
    name: cleanSpotifyText(entity.name),
    creator: creator || "Spotify",
    cover,
    totalTracks: tracks.length,
    tracks,
  };

  if (spotifyCache.size > 80) {
    const oldestKey = spotifyCache.keys().next().value;
    if (oldestKey) spotifyCache.delete(oldestKey);
  }
  spotifyCache.set(cacheKey, { ts: Date.now(), payload });
  return payload;
}

function normalizeMatchTokens(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

async function matchSpotifyTrackToYouTube(title, artist, durationSec = 0) {
  const cleanTitle = cleanSpotifyText(title);
  const cleanArtist = cleanSpotifyText(artist);
  if (!cleanTitle) return null;

  const primaryArtist = cleanArtist.split(/,|&|\bfeat\.?\b|\bft\.?\b/i)[0].trim();
  const baseQuery = primaryArtist ? `${primaryArtist} ${cleanTitle}` : cleanTitle;

  let candidates = [];
  try {
    candidates = await searchYouTube(baseQuery, 6, "songs");
  } catch {}
  if (candidates.length === 0) {
    try {
      candidates = await searchYouTube(baseQuery, 6, "videos");
    } catch {}
  }
  if (candidates.length === 0) return null;

  const titleLower = cleanTitle.toLowerCase();
  const artistLower = primaryArtist.toLowerCase();
  const titleTokens = normalizeMatchTokens(cleanTitle);
  const unwantedTags = ["cover", "karaoke", "instrumental", "nightcore", "slowed", "sped up", "8d audio", "1 hour", "remix"];

  let best = candidates[0];
  let bestScore = -Infinity;

  for (const cand of candidates) {
    let score = 0;
    const candTitle = String(cand.title || "").toLowerCase();
    const candArtist = String(cand.artist || "").toLowerCase();

    if (durationSec > 30 && cand.duration > 30) {
      const diff = Math.abs(cand.duration - durationSec);
      if (diff <= 10) score += 36;
      else if (diff <= 25) score += 22;
      else if (diff <= 45) score += 8;
      else if (diff > 120) score -= 28;
    }

    if (candTitle.includes("official audio") || candArtist.includes(" - topic")) score += 22;
    else if (candTitle.includes("official lyric") || candTitle.includes("official video") || candArtist.includes("vevo")) score += 14;

    if (titleTokens.length > 0) {
      let matchedWords = 0;
      for (const tok of titleTokens) {
        if (candTitle.includes(tok)) matchedWords += 1;
      }
      score += Math.round((matchedWords / titleTokens.length) * 24);
    }

    if (artistLower && (candArtist.includes(artistLower) || candTitle.includes(artistLower))) {
      score += 14;
    }

    for (const tag of unwantedTags) {
      if (candTitle.includes(tag) && !titleLower.includes(tag)) {
        score -= 32;
      }
    }
    if (/\blive\b/.test(candTitle) && !/\blive\b/.test(titleLower)) {
      score -= 14;
    }

    if (score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }

  return {
    ...best,
    title: cleanTitle,
    artist: cleanArtist || best.artist,
    album: "Imported from Spotify",
    importedFrom: "spotify",
  };
}

async function handleApiSpotifyPlaylist(reqUrl, res) {
  const rawUrl = (reqUrl.searchParams.get("url") || "").trim();
  if (!rawUrl) {
    sendJson(res, 400, { error: "Tempel link playlist, album, atau lagu Spotify terlebih dahulu." });
    return;
  }

  try {
    const payload = await fetchSpotifyCollection(rawUrl);
    sendJson(res, 200, payload);
  } catch (err) {
    if (err && err.code === "INVALID_URL") {
      sendJson(res, 400, {
        error: "Link tidak dikenali. Gunakan link Spotify (contoh: https://open.spotify.com/playlist/...).",
      });
      return;
    }
    if (err && err.code === "EMPTY_PLAYLIST") {
      sendJson(res, 404, {
        error: "Playlist Spotify tersebut masih kosong.",
      });
      return;
    }
    if (err && err.code === "NOT_FOUND") {
      sendJson(res, 404, {
        error: "Playlist tidak ditemukan atau masih Private. Pastikan playlist Spotify sudah diset Public.",
      });
      return;
    }
    sendJson(res, 502, {
      error: "Gagal mengambil data dari Spotify. Coba lagi sebentar.",
    });
  }
}

async function handleApiMatchTrack(reqUrl, res) {
  const title = (reqUrl.searchParams.get("title") || "").trim();
  const artist = (reqUrl.searchParams.get("artist") || "").trim();
  const duration = Number(reqUrl.searchParams.get("duration")) || 0;
  if (!title) {
    sendJson(res, 400, { found: false, track: null });
    return;
  }
  try {
    const track = await matchSpotifyTrackToYouTube(title, artist, duration);
    sendJson(res, 200, { found: Boolean(track), track });
  } catch {
    sendJson(res, 200, { found: false, track: null });
  }
}

async function checkYouTubeEmbeddable(videoId) {
  if (!videoId || !/^[A-Za-z0-9_-]{8,15}$/.test(videoId)) return false;
  const cached = embedCheckCache.get(videoId);
  if (cached && Date.now() - cached.ts < EMBED_CHECK_TTL_MS) {
    return cached.ok;
  }
  try {
    const resp = await fetch(`https://www.youtube.com/embed/${videoId}`, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        Referer: "https://mosamusic.my.id/",
      },
      signal: AbortSignal.timeout(5000),
    });
    if (!resp.ok) {
      embedCheckCache.set(videoId, { ts: Date.now(), ok: false });
      return false;
    }
    const html = await resp.text();
    const blocked =
      /VIDEO_EMBEDDING_DISABLED|Playback on other websites has been disabled|LOGIN_REQUIRED|status\\?":\\?"UNPLAYABLE|status\\?":\\?"ERROR/i.test(
        html
      );
    const ok = !blocked;
    if (embedCheckCache.size > 400) {
      const oldest = embedCheckCache.keys().next().value;
      if (oldest) embedCheckCache.delete(oldest);
    }
    embedCheckCache.set(videoId, { ts: Date.now(), ok });
    return ok;
  } catch {
    return true;
  }
}

async function findAlternativeEmbeddableTrack(title, artist, durationSec = 0, excludeSet = new Set()) {
  const cleanTitle = cleanSongMetadataForLyrics(title) || cleanSpotifyText(title);
  const cleanArtist = cleanSpotifyText(artist).replace(/\s*-\s*Topic$/i, "").trim();
  if (!cleanTitle) return null;

  const primaryArtist = cleanArtist && !/music|unknown|library/i.test(cleanArtist)
    ? cleanArtist.split(/,|&|\bfeat\.?\b|\bft\.?\b/i)[0].trim()
    : "";
  const baseQuery = primaryArtist ? `${primaryArtist} ${cleanTitle}` : cleanTitle;

  const searches = [
    [baseQuery, "songs"],
    [baseQuery, "videos"],
    [`${baseQuery} lyrics`, "videos"],
  ];

  const pool = [];
  const seen = new Set(excludeSet);

  for (const [q, mode] of searches) {
    try {
      const items = await searchYouTube(q, 8, mode);
      for (const item of items) {
        if (!item?.videoId || seen.has(item.videoId)) continue;
        seen.add(item.videoId);
        pool.push(item);
      }
      if (pool.length >= 8) break;
    } catch {}
  }

  if (pool.length === 0) return null;

  const titleLower = cleanTitle.toLowerCase();
  const artistLower = primaryArtist.toLowerCase();
  const titleTokens = normalizeMatchTokens(cleanTitle);
  const unwantedTags = ["karaoke", "instrumental", "nightcore", "slowed", "sped up", "8d audio", "1 hour", "cover"];

  const scored = pool.map((cand) => {
    let score = 0;
    const candTitle = String(cand.title || "").toLowerCase();
    const candArtist = String(cand.artist || "").toLowerCase();
    if (durationSec > 30 && cand.duration > 30) {
      const diff = Math.abs(cand.duration - durationSec);
      if (diff <= 15) score += 32;
      else if (diff <= 35) score += 18;
      else if (diff > 120) score -= 24;
    }
    if (candTitle.includes("lyric") || candTitle.includes("audio")) score += 16;
    if (titleTokens.length > 0) {
      let matched = 0;
      for (const tok of titleTokens) if (candTitle.includes(tok)) matched += 1;
      score += Math.round((matched / titleTokens.length) * 26);
    }
    if (artistLower && (candArtist.includes(artistLower) || candTitle.includes(artistLower))) score += 14;
    for (const tag of unwantedTags) {
      if (candTitle.includes(tag) && !titleLower.includes(tag)) score -= 28;
    }
    return { cand, score };
  });

  scored.sort((a, b) => b.score - a.score);

  for (const { cand } of scored.slice(0, 6)) {
    const embeddable = await checkYouTubeEmbeddable(cand.videoId);
    if (embeddable) {
      return {
        ...cand,
        title: cleanSpotifyText(title) || cand.title,
        artist: cleanSpotifyText(artist) || cand.artist,
      };
    }
  }
  return scored[0]?.cand || null;
}

async function handleApiAltVideo(reqUrl, res) {
  const title = (reqUrl.searchParams.get("title") || "").trim();
  const artist = (reqUrl.searchParams.get("artist") || "").trim();
  const duration = Number(reqUrl.searchParams.get("duration")) || 0;
  const excludeRaw = (reqUrl.searchParams.get("exclude") || "").trim();
  const excludeSet = new Set(
    excludeRaw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  );
  if (!title) {
    sendJson(res, 400, { found: false, track: null });
    return;
  }
  try {
    const track = await findAlternativeEmbeddableTrack(title, artist, duration, excludeSet);
    sendJson(res, 200, { found: Boolean(track), track });
  } catch {
    sendJson(res, 200, { found: false, track: null });
  }
}

function handleApiVersion(res) {
  const versionPath = path.join(root, "version.json");
  try {
    const raw = fs.readFileSync(versionPath, "utf8");
    const parsed = JSON.parse(raw);
    sendJson(res, 200, {
      version: String(parsed.version || "1.0.5"),
      buildId: String(parsed.buildId || "1.0.5"),
      notes: String(parsed.notes || "Pembaruan Mosa Music tersedia"),
      updatedAt: String(parsed.updatedAt || ""),
    });
  } catch {
    sendJson(res, 200, {
      version: "1.0.5",
      buildId: "1.0.5",
      notes: "Mosa Music",
      updatedAt: "",
    });
  }
}

async function handleApiTrackInfo(reqUrl, res) {
  const videoId = (reqUrl.searchParams.get("v") || "").trim();
  if (!/^[A-Za-z0-9_-]{8,15}$/.test(videoId)) {
    sendJson(res, 400, { found: false, track: null });
    return;
  }
  try {
    const oe = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`,
      { signal: AbortSignal.timeout(7000) }
    );
    let title = "";
    let artist = "YouTube Music";
    if (oe.ok) {
      const d = await oe.json();
      title = cleanSpotifyText(d.title || "");
      artist = cleanSpotifyText(String(d.author_name || "").replace(/\s*-\s*Topic$/i, "")) || "YouTube Music";
    }
    if (title) {
      try {
        const ytmHits = await searchYouTube(`${artist} ${title}`, 5, "songs");
        const exact = ytmHits.find((t) => t.videoId === videoId);
        if (exact) {
          sendJson(res, 200, { found: true, track: exact });
          return;
        }
      } catch {}
    }
    sendJson(res, 200, {
      found: true,
      track: {
        id: `yt-${videoId}`,
        videoId,
        title: title || "Shared Track",
        artist,
        album: "Shared from Discord",
        mood: "Song",
        artwork: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        duration: 210,
        durationText: "3:30",
        type: "youtube",
        source: "youtube",
        catalog: "ytmusic",
      },
    });
  } catch {
    sendJson(res, 200, { found: false, track: null });
  }
}

function handleApiLocalLibrary(reqUrl, res) {
  const query = (reqUrl.searchParams.get("q") || "").trim().toLowerCase();
  let results = scanLocalMusicLibrary(musicDir);
  if (query) {
    results = results.filter(
      (t) =>
        t.title.toLowerCase().includes(query) ||
        t.artist.toLowerCase().includes(query)
    );
  }
  sendJson(res, 200, {
    folder: "music",
    count: results.length,
    results,
  });
}

function buildCacheHeaders(ext) {
  if (NO_STORE_EXTENSIONS.has(ext)) {
    return {
      "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
      "CDN-Cache-Control": "no-store",
      "Cloudflare-CDN-Cache-Control": "no-store",
      Pragma: "no-cache",
      Expires: "0",
    };
  }
  return {
    "Cache-Control": "public, max-age=3600",
  };
}

function serveFileWithRange(req, res, filePath, stats) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = mimeTypes[ext] || "application/octet-stream";
  const fileSize = stats.size;
  const cacheHeaders = buildCacheHeaders(ext);

  const rangeHeader = req.headers.range;
  if (rangeHeader && /^bytes=/i.test(rangeHeader)) {
    const parts = rangeHeader.replace(/^bytes=/i, "").split(",")[0].trim().split("-");
    let start = parts[0] === "" ? NaN : Number.parseInt(parts[0], 10);
    let end = parts[1] === "" ? fileSize - 1 : Number.parseInt(parts[1], 10);

    if (Number.isNaN(start) && !Number.isNaN(end)) {
      start = Math.max(0, fileSize - end);
      end = fileSize - 1;
    } else {
      if (Number.isNaN(start)) start = 0;
      if (Number.isNaN(end) || end >= fileSize) end = fileSize - 1;
    }

    if (start < 0 || start >= fileSize || start > end) {
      res.writeHead(416, {
        "Content-Range": `bytes */${fileSize}`,
        "Accept-Ranges": "bytes",
      });
      res.end();
      return;
    }

    const chunkSize = end - start + 1;
    res.writeHead(206, {
      "Content-Type": contentType,
      "Content-Range": `bytes ${start}-${end}/${fileSize}`,
      "Content-Length": chunkSize,
      "Accept-Ranges": "bytes",
      ...cacheHeaders,
    });

    if (req.method === "HEAD") {
      res.end();
      return;
    }
    const stream = fs.createReadStream(filePath, { start, end });
    stream.on("error", () => res.destroy());
    stream.pipe(res);
    return;
  }

  res.writeHead(200, {
    "Content-Type": contentType,
    "Content-Length": fileSize,
    "Accept-Ranges": "bytes",
    ...cacheHeaders,
  });

  if (req.method === "HEAD") {
    res.end();
    return;
  }
  const stream = fs.createReadStream(filePath);
  stream.on("error", () => res.destroy());
  stream.pipe(res);
}

const server = http.createServer((req, res) => {
  const reqUrl = new URL(req.url || "/", `http://127.0.0.1:${port}`);
  const reqPath = reqUrl.pathname;

  if (reqPath === "/api/youtube-search") {
    handleApiYouTubeSearch(reqUrl, res);
    return;
  }

  if (reqPath === "/api/search-catalog") {
    handleApiSearchCatalog(reqUrl, res);
    return;
  }

  if (reqPath === "/api/discover") {
    handleApiDiscover(reqUrl, res);
    return;
  }

  if (reqPath === "/api/artist") {
    handleApiArtist(reqUrl, res);
    return;
  }

  if (reqPath === "/api/album") {
    handleApiAlbum(reqUrl, res);
    return;
  }

  if (reqPath === "/api/radio") {
    handleApiRadio(reqUrl, res);
    return;
  }

  if (reqPath === "/api/mix") {
    handleApiMix(reqUrl, res);
    return;
  }

  if (reqPath === "/api/local-library") {
    handleApiLocalLibrary(reqUrl, res);
    return;
  }

  if (reqPath === "/api/lyrics") {
    handleApiLyrics(reqUrl, res);
    return;
  }

  if (reqPath === "/api/spotify-playlist") {
    handleApiSpotifyPlaylist(reqUrl, res);
    return;
  }

  if (reqPath === "/api/match-track") {
    handleApiMatchTrack(reqUrl, res);
    return;
  }

  if (reqPath === "/api/alt-video") {
    handleApiAltVideo(reqUrl, res);
    return;
  }

  if (reqPath === "/api/version") {
    handleApiVersion(res);
    return;
  }

  if (reqPath === "/api/track-info") {
    handleApiTrackInfo(reqUrl, res);
    return;
  }

  let decodedPath;
  try {
    decodedPath = decodeURIComponent(reqPath);
  } catch {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Bad Request");
    return;
  }

  const cleanRel = decodedPath === "/" ? "index.html" : decodedPath.replace(/^\/+/, "");
  const filePath = path.resolve(root, cleanRel);
  const relToRoot = path.relative(root, filePath);

  if (
    relToRoot.startsWith("..") ||
    path.isAbsolute(relToRoot) ||
    relToRoot.split(path.sep).some((seg) => seg.startsWith("."))
  ) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Forbidden");
    return;
  }

  if (relToRoot.startsWith(`music${path.sep}`)) {
    const ext = path.extname(filePath).toLowerCase();
    if (!AUDIO_EXTENSIONS.has(ext)) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Forbidden");
      return;
    }
  }

  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not Found");
      return;
    }

    serveFileWithRange(req, res, filePath, stats);
  });
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Mosa Music running at http://localhost:${port}`);
});
