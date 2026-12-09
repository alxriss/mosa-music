import http from "node:http";
import fs from "node:fs";
import path from "node:path";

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
  ".ico": "image/x-icon",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".opus": "audio/ogg",
  ".flac": "audio/flac",
  ".webm": "audio/webm",
};

const searchCache = new Map();
const lyricsCache = new Map();
const spotifyCache = new Map();
const CACHE_TTL_MS = 5 * 60 * 1000;
const LYRICS_TTL_MS = 30 * 60 * 1000;
const SPOTIFY_TTL_MS = 10 * 60 * 1000;

const ALLOWED_CORS_ORIGINS = new Set([
  "https://mosamusic.my.id",
  "https://www.mosamusic.my.id",
]);

function buildCorsHeaders(req) {
  const origin = req?.headers?.origin || "";
  if (!ALLOWED_CORS_ORIGINS.has(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "Range, Content-Type",
    "Access-Control-Expose-Headers": "Content-Range, Content-Length, Accept-Ranges",
    "Access-Control-Allow-Private-Network": "true",
    Vary: "Origin",
  };
}

function sendJson(res, status, payload, req = null) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...buildCorsHeaders(req),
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
    for (const time of timestamps) lines.push({ time, text });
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
  if (cached && Date.now() - cached.ts < LYRICS_TTL_MS) return cached.payload;

  const headers = { Accept: "application/json", "User-Agent": "MosaMusicDesktop/1.0" };
  let best = null;

  if (cleanArtist && cleanArtist !== "Mosa Ensemble" && cleanArtist !== "PC Music Library") {
    try {
      const params = new URLSearchParams({ track_name: cleanTitle, artist_name: cleanArtist });
      if (durationSec > 30) params.set("duration", String(Math.round(durationSec)));
      const r = await fetch(`https://lrclib.net/api/get?${params.toString()}`, { headers, signal: AbortSignal.timeout(7000) });
      if (r.ok) {
        const d = await r.json();
        if (d && (d.syncedLyrics || d.plainLyrics)) best = d;
      }
    } catch {}
  }

  if (!best) {
    try {
      const q = cleanArtist && !/library|local|unknown/i.test(cleanArtist) ? `${cleanArtist} ${cleanTitle}` : cleanTitle;
      const r = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(q)}`, { headers, signal: AbortSignal.timeout(8000) });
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
    payload = { found: lines.length > 0, source: "LRCLIB", isSynced: true, lines };
  } else {
    const lines = String(best.plainLyrics || "").split(/\r?\n/).map((t) => t.trim()).filter(Boolean).map((text) => ({ time: -1, text }));
    payload = { found: lines.length > 0, source: "LRCLIB", isSynced: false, lines };
  }

  lyricsCache.set(cacheKey, { ts: Date.now(), payload });
  return payload;
}

const YTM_SONGS_PARAMS = "EgWKAQIIAWoMEAMQBBAJEAoQBRAV";
const YTM_VIDEOS_PARAMS = "EgWKAQIQAWoMEAMQBBAJEAoQBRAV";

function upgradeYtmThumbnail(url, videoId) {
  if (typeof url === "string" && url.includes("googleusercontent.com")) {
    return url.replace(/=w\d+-h\d+[^&]*/i, "=w544-h544-l90-rj");
  }
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}

async function fetchYouTubeMusicCategory(query, params, limit, isVideoCategory) {
  const resp = await fetch("https://music.youtube.com/youtubei/v1/search?prettyPrint=false", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      "Accept-Language": "en-US,en;q=0.9",
      Origin: "https://music.youtube.com",
      Referer: "https://music.youtube.com/",
    },
    body: JSON.stringify({
      context: { client: { clientName: "WEB_REMIX", clientVersion: "1.20250219.01.00", hl: "en", gl: "ID" } },
      query,
      params,
    }),
    signal: AbortSignal.timeout(12000),
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const data = await resp.json();
  const renderers = [];
  const stack = [data];
  while (stack.length > 0 && renderers.length < limit * 3) {
    const node = stack.pop();
    if (!node || typeof node !== "object") continue;
    if (node.musicResponsiveListItemRenderer) { renderers.push(node.musicResponsiveListItemRenderer); continue; }
    if (Array.isArray(node)) { for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]); }
    else { const vals = Object.values(node); for (let i = vals.length - 1; i >= 0; i--) if (vals[i] && typeof vals[i] === "object") stack.push(vals[i]); }
  }
  const wantsLongMix = /\b(mix|album|hour|jam|nonstop|medley|concert|set|podcast)\b/i.test(query);
  const seen = new Set();
  const items = [];
  for (const m of renderers) {
    const videoId = m.playlistItemData?.videoId || m.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId || "";
    if (!videoId || seen.has(videoId)) continue;
    const cols = m.flexColumns || [];
    const title = (cols[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || []).map((r) => r.text).join("").trim();
    if (!title) continue;
    const subRuns = cols[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
    const artists = [];
    let album = "";
    let durationText = "";
    let views = "";
    const fallbackChunks = [];
    for (const run of subRuns) {
      const txt = String(run?.text || "").trim();
      if (!txt || txt === "•" || txt === "," || txt === "&") continue;
      const pageType = run?.navigationEndpoint?.browseEndpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType || "";
      if (pageType === "MUSIC_PAGE_TYPE_ARTIST" || pageType === "MUSIC_PAGE_TYPE_USER_CHANNEL") artists.push(txt);
      else if (pageType === "MUSIC_PAGE_TYPE_ALBUM") album = txt;
      else if (/^\d{1,2}:\d{2}(?::\d{2})?$/.test(txt)) durationText = txt;
      else if (/\b(views?|plays?)\b/i.test(txt)) views = txt;
      else if (!/^(song|video|single|ep|album)$/i.test(txt)) fallbackChunks.push(txt);
    }
    const durationSec = parseDurationText(durationText);
    if (durationSec > 0 && durationSec < 40) continue;
    if (!wantsLongMix && durationSec > 1800) continue;
    const artist = artists.length > 0 ? artists.join(", ") : fallbackChunks[0] || "YouTube Music";
    const thumbs = m.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
    const artwork = upgradeYtmThumbnail(thumbs[thumbs.length - 1]?.url || "", videoId);
    seen.add(videoId);
    items.push({
      id: `yt-${videoId}`,
      videoId,
      title,
      artist,
      album: album || views || "YouTube Music",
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
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) return cached.items;
  const seen = new Set();
  const items = [];
  const pushUnique = (list) => { for (const it of list) { if (!it?.videoId || seen.has(it.videoId)) continue; seen.add(it.videoId); items.push(it); } };
  if (mode === "videos") {
    pushUnique(await fetchYouTubeMusicCategory(query, YTM_VIDEOS_PARAMS, limit, true));
  } else {
    pushUnique(await fetchYouTubeMusicCategory(query, YTM_SONGS_PARAMS, limit, false));
    if (items.length < Math.min(4, limit)) {
      try { pushUnique(await fetchYouTubeMusicCategory(query, YTM_VIDEOS_PARAMS, limit, true)); } catch {}
    }
  }
  const finalItems = items.slice(0, limit);
  if (finalItems.length > 0) searchCache.set(cacheKey, { ts: Date.now(), items: finalItems });
  return finalItems;
}

function scanMusicDir(dir, baseDir = dir, results = [], depth = 0) {
  if (depth > 3) return results;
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
      scanMusicDir(fullPath, baseDir, results, depth + 1);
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

function serveFileWithRange(req, res, filePath, stats) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = mimeTypes[ext] || "application/octet-stream";
  const fileSize = stats.size;
  const corsHeaders = buildCorsHeaders(req);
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
      res.writeHead(416, { "Content-Range": `bytes */${fileSize}`, "Accept-Ranges": "bytes", ...corsHeaders });
      res.end();
      return;
    }
    res.writeHead(206, {
      "Content-Type": contentType,
      "Content-Range": `bytes ${start}-${end}/${fileSize}`,
      "Content-Length": end - start + 1,
      "Accept-Ranges": "bytes",
      ...corsHeaders,
    });
    if (req.method === "HEAD") { res.end(); return; }
    fs.createReadStream(filePath, { start, end }).pipe(res);
    return;
  }

  res.writeHead(200, {
    "Content-Type": contentType,
    "Content-Length": fileSize,
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
    ...corsHeaders,
  });
  if (req.method === "HEAD") { res.end(); return; }
  fs.createReadStream(filePath).pipe(res);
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
  if (uriMatch) return { type: uriMatch[1].toLowerCase(), id: uriMatch[2] };
  const embeddedUrl = text.match(/https?:\/\/[^\s"'<>]+/i);
  if (embeddedUrl) text = embeddedUrl[0].replace(/[),.!?]+$/, "");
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
  if (pathMatch) return { type: pathMatch[1].toLowerCase(), id: pathMatch[2] };
  if (host !== "open.spotify.com" && host !== "play.spotify.com") return { shortUrl: parsed.toString() };
  return null;
}

async function resolveSpotifyShortUrl(shortUrl) {
  let current = shortUrl;
  for (let hop = 0; hop < 5; hop++) {
    const parsed = new URL(current);
    if (!ALLOWED_SPOTIFY_HOSTS.has(parsed.hostname.toLowerCase())) return null;
    const direct = extractSpotifyResource(current);
    if (direct && direct.type && direct.id) return direct;
    const resp = await fetch(current, {
      method: "GET",
      redirect: "manual",
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36" },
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
    const linkMatch = html.match(/https:\/\/open\.spotify\.com\/(?:intl-[a-z0-9-]+\/)?(?:user\/[^/"']+\/)?(playlist|album|track|artist)\/([A-Za-z0-9]{10,40})/i);
    if (linkMatch) return { type: linkMatch[1].toLowerCase(), id: linkMatch[2] };
    break;
  }
  return null;
}

async function fetchSpotifyCollection(rawInput) {
  let resource = extractSpotifyResource(rawInput);
  if (!resource) { const err = new Error("INVALID_URL"); err.code = "INVALID_URL"; throw err; }
  if (resource.shortUrl) {
    resource = await resolveSpotifyShortUrl(resource.shortUrl);
    if (!resource || !resource.type || !resource.id) { const err = new Error("INVALID_URL"); err.code = "INVALID_URL"; throw err; }
  }
  const cacheKey = `${resource.type}:${resource.id}`;
  const cached = spotifyCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < SPOTIFY_TTL_MS) return cached.payload;

  const resp = await fetch(`https://open.spotify.com/embed/${resource.type}/${resource.id}`, {
    headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36", "Accept-Language": "en-US,en;q=0.9" },
    signal: AbortSignal.timeout(12000),
  });
  if (!resp.ok) { const err = new Error("NOT_FOUND"); err.code = "NOT_FOUND"; throw err; }
  const html = await resp.text();
  const nextDataMatch = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!nextDataMatch) { const err = new Error("NOT_FOUND"); err.code = "NOT_FOUND"; throw err; }
  const parsed = JSON.parse(nextDataMatch[1]);
  const entity = parsed?.props?.pageProps?.state?.data?.entity;
  if (!entity || !entity.name) { const err = new Error("NOT_FOUND"); err.code = "NOT_FOUND"; throw err; }

  const coverSources = entity.coverArt?.sources || entity.visualIdentity?.image || [];
  const sortedCovers = [...coverSources].filter((s) => s && typeof s.url === "string").sort((a, b) => Number(b.width || b.maxWidth || 0) - Number(a.width || a.maxWidth || 0));
  const cover = sortedCovers[0]?.url || "";

  let tracks = [];
  if (resource.type === "track") {
    const artistNames = Array.isArray(entity.artists) ? entity.artists.map((a) => cleanSpotifyText(a.name)).filter(Boolean).join(", ") : cleanSpotifyText(entity.subtitle);
    tracks = [{ spotifyUri: entity.uri || `spotify:track:${resource.id}`, title: cleanSpotifyText(entity.name), artist: artistNames || "Spotify", duration: Math.round((Number(entity.duration) || 0) / 1000) }];
  } else if (Array.isArray(entity.trackList)) {
    tracks = entity.trackList.map((item) => {
      const title = cleanSpotifyText(item?.title);
      const artist = cleanSpotifyText(item?.subtitle) || cleanSpotifyText(entity.subtitle) || "Spotify";
      return title ? { spotifyUri: item?.uri || "", title, artist, duration: Math.round((Number(item?.duration) || 0) / 1000) } : null;
    }).filter(Boolean);
  }
  if (tracks.length === 0) { const err = new Error("EMPTY_PLAYLIST"); err.code = "EMPTY_PLAYLIST"; throw err; }

  const creator = cleanSpotifyText(entity.subtitle) || (Array.isArray(entity.artists) ? entity.artists.map((a) => cleanSpotifyText(a.name)).filter(Boolean).join(", ") : "Spotify");
  const payload = { type: resource.type, id: resource.id, url: `https://open.spotify.com/${resource.type}/${resource.id}`, name: cleanSpotifyText(entity.name), creator: creator || "Spotify", cover, totalTracks: tracks.length, tracks };
  if (spotifyCache.size > 80) { const oldest = spotifyCache.keys().next().value; if (oldest) spotifyCache.delete(oldest); }
  spotifyCache.set(cacheKey, { ts: Date.now(), payload });
  return payload;
}

function normalizeMatchTokens(str) {
  return String(str || "").toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, " ").split(/\s+/).filter((w) => w.length >= 2);
}

async function matchSpotifyTrackToYouTube(title, artist, durationSec = 0) {
  const cleanTitle = cleanSpotifyText(title);
  const cleanArtist = cleanSpotifyText(artist);
  if (!cleanTitle) return null;
  const primaryArtist = cleanArtist.split(/,|&|\bfeat\.?\b|\bft\.?\b/i)[0].trim();
  const baseQuery = primaryArtist ? `${primaryArtist} ${cleanTitle}` : cleanTitle;
  let candidates = [];
  try { candidates = await searchYouTube(baseQuery, 6, "songs"); } catch {}
  if (candidates.length === 0) { try { candidates = await searchYouTube(baseQuery, 6, "videos"); } catch {} }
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
      let matched = 0;
      for (const tok of titleTokens) if (candTitle.includes(tok)) matched += 1;
      score += Math.round((matched / titleTokens.length) * 24);
    }
    if (artistLower && (candArtist.includes(artistLower) || candTitle.includes(artistLower))) score += 14;
    for (const tag of unwantedTags) if (candTitle.includes(tag) && !titleLower.includes(tag)) score -= 32;
    if (/\blive\b/.test(candTitle) && !/\blive\b/.test(titleLower)) score -= 14;
    if (score > bestScore) { bestScore = score; best = cand; }
  }
  return { ...best, title: cleanTitle, artist: cleanArtist || best.artist, album: "Imported from Spotify", importedFrom: "spotify" };
}

export function startEmbeddedServer({ webRoot, musicDir }) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 3456;
      const reqUrl = new URL(req.url || "/", `http://127.0.0.1:${port}`);
      const reqPath = reqUrl.pathname;

      if (reqPath === "/api/youtube-search") {
        const q = (reqUrl.searchParams.get("q") || "").trim();
        const limit = Math.min(20, Math.max(4, Number(reqUrl.searchParams.get("limit")) || 14));
        if (!q) return sendJson(res, 200, { query: "", results: [] });
        try {
          const results = await searchYouTube(q, limit);
          return sendJson(res, 200, { query: q, results });
        } catch {
          return sendJson(res, 502, { error: "Search temporarily unavailable", results: [] });
        }
      }

      if (reqPath === "/api/lyrics") {
        const title = (reqUrl.searchParams.get("title") || "").trim();
        const artist = (reqUrl.searchParams.get("artist") || "").trim();
        const duration = Number(reqUrl.searchParams.get("duration")) || 0;
        try {
          return sendJson(res, 200, await fetchLyricsFromLrclib(title, artist, duration));
        } catch {
          return sendJson(res, 200, { found: false, source: "LRCLIB", isSynced: false, lines: [] });
        }
      }

      if (reqPath === "/api/spotify-playlist") {
        const rawUrl = (reqUrl.searchParams.get("url") || "").trim();
        if (!rawUrl) return sendJson(res, 400, { error: "Tempel link playlist, album, atau lagu Spotify terlebih dahulu." });
        try {
          return sendJson(res, 200, await fetchSpotifyCollection(rawUrl));
        } catch (err) {
          if (err && err.code === "INVALID_URL") return sendJson(res, 400, { error: "Link tidak dikenali. Gunakan link Spotify (contoh: https://open.spotify.com/playlist/...)." });
          if (err && err.code === "EMPTY_PLAYLIST") return sendJson(res, 404, { error: "Playlist Spotify tersebut masih kosong." });
          if (err && err.code === "NOT_FOUND") return sendJson(res, 404, { error: "Playlist tidak ditemukan atau masih Private. Pastikan playlist Spotify sudah diset Public." });
          return sendJson(res, 502, { error: "Gagal mengambil data dari Spotify. Coba lagi sebentar." });
        }
      }

      if (reqPath === "/api/match-track") {
        const title = (reqUrl.searchParams.get("title") || "").trim();
        const artist = (reqUrl.searchParams.get("artist") || "").trim();
        const duration = Number(reqUrl.searchParams.get("duration")) || 0;
        if (!title) return sendJson(res, 400, { found: false, track: null });
        try {
          const track = await matchSpotifyTrackToYouTube(title, artist, duration);
          return sendJson(res, 200, { found: Boolean(track), track });
        } catch {
          return sendJson(res, 200, { found: false, track: null });
        }
      }

      if (req.method === "OPTIONS") {
        res.writeHead(204, buildCorsHeaders(req));
        res.end();
        return;
      }

      if (reqPath === "/api/version") {
        try {
          const parsed = JSON.parse(fs.readFileSync(path.join(webRoot, "version.json"), "utf8"));
          return sendJson(res, 200, parsed, req);
        } catch {
          return sendJson(res, 200, { version: "1.0.5", buildId: "1.0.5", notes: "Mosa Music" }, req);
        }
      }

      if (reqPath === "/api/track-info") {
        const videoId = (reqUrl.searchParams.get("v") || "").trim();
        if (!/^[A-Za-z0-9_-]{8,15}$/.test(videoId)) return sendJson(res, 400, { found: false, track: null }, req);
        return sendJson(res, 200, {
          found: true,
          track: {
            id: `yt-${videoId}`,
            videoId,
            title: "Shared Track",
            artist: "YouTube Music",
            album: "Shared from Discord",
            mood: "Song",
            artwork: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
            duration: 210,
            durationText: "3:30",
            type: "youtube",
            source: "youtube",
            catalog: "ytmusic",
          },
        }, req);
      }

      if (reqPath === "/api/alt-video") {
        const title = (reqUrl.searchParams.get("title") || "").trim();
        const artist = (reqUrl.searchParams.get("artist") || "").trim();
        const excludeSet = new Set((reqUrl.searchParams.get("exclude") || "").split(",").map((s) => s.trim()).filter(Boolean));
        if (!title) return sendJson(res, 400, { found: false, track: null }, req);
        try {
          const candidates = await searchYouTube(`${artist} ${title} lyrics`.trim(), 8);
          const pick = candidates.find((c) => c && c.videoId && !excludeSet.has(c.videoId)) || null;
          return sendJson(res, 200, { found: Boolean(pick), track: pick ? { ...pick, title, artist: artist || pick.artist } : null }, req);
        } catch {
          return sendJson(res, 200, { found: false, track: null }, req);
        }
      }

      if (reqPath === "/api/local-library") {
        const q = (reqUrl.searchParams.get("q") || "").trim().toLowerCase();
        let results = musicDir ? scanMusicDir(musicDir) : [];
        if (q) results = results.filter((t) => t.title.toLowerCase().includes(q) || t.artist.toLowerCase().includes(q));
        return sendJson(res, 200, { folder: musicDir || "", count: results.length, results }, req);
      }

      let decodedPath;
      try {
        decodedPath = decodeURIComponent(reqPath);
      } catch {
        res.writeHead(400);
        res.end("Bad Request");
        return;
      }

      if (decodedPath.startsWith("/music/") && musicDir) {
        const rel = decodedPath.slice("/music/".length);
        const target = path.resolve(musicDir, rel);
        const relCheck = path.relative(musicDir, target);
        const ext = path.extname(target).toLowerCase();
        if (relCheck.startsWith("..") || path.isAbsolute(relCheck) || !AUDIO_EXTENSIONS.has(ext)) {
          res.writeHead(403);
          res.end("Forbidden");
          return;
        }
        return fs.stat(target, (err, stats) => {
          if (err || !stats.isFile()) { res.writeHead(404); res.end("Not Found"); return; }
          serveFileWithRange(req, res, target, stats);
        });
      }

      const cleanRel = decodedPath === "/" ? "index.html" : decodedPath.replace(/^\/+/, "");
      const filePath = path.resolve(webRoot, cleanRel);
      const relToRoot = path.relative(webRoot, filePath);
      if (relToRoot.startsWith("..") || path.isAbsolute(relToRoot)) {
        res.writeHead(403);
        res.end("Forbidden");
        return;
      }
      fs.stat(filePath, (err, stats) => {
        if (err || !stats.isFile()) { res.writeHead(404); res.end("Not Found"); return; }
        serveFileWithRange(req, res, filePath, stats);
      });
    });

    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}
