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
const CACHE_TTL_MS = 5 * 60 * 1000;
const LYRICS_TTL_MS = 30 * 60 * 1000;

function sendJson(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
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

async function searchYouTube(rawQuery, limit = 16) {
  const query = rawQuery.trim();
  const cacheKey = `yt::${query.toLowerCase()}::${limit}`;
  const cached = searchCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) return cached.items;

  const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&sp=EgIQAQ%253D%253D&hl=en`;
  const resp = await fetch(searchUrl, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      "Accept-Language": "en-US,en;q=0.9",
    },
    signal: AbortSignal.timeout(14000),
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const html = await resp.text();
  const match = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/);
  if (!match) throw new Error("Unable to parse results");

  const data = JSON.parse(match[1]);
  const videoNodes = [];
  const stack = [data];
  while (stack.length > 0 && videoNodes.length < limit * 4) {
    const node = stack.pop();
    if (!node || typeof node !== "object") continue;
    if (node.videoRenderer?.videoId) {
      videoNodes.push(node.videoRenderer);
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

  const seen = new Set();
  const items = [];
  for (const v of videoNodes) {
    if (!v?.videoId || seen.has(v.videoId)) continue;
    const durationText = v.lengthText?.simpleText || "";
    const durationSec = parseDurationText(durationText);
    if (durationSec < 45) continue;
    const title = (v.title?.runs || []).map((r) => r.text).join("").trim();
    const artist = v.ownerText?.runs?.[0]?.text || v.longBylineText?.runs?.[0]?.text || "Music";
    const views = v.shortViewCountText?.simpleText || "";
    seen.add(v.videoId);
    items.push({
      id: `yt-${v.videoId}`,
      videoId: v.videoId,
      title,
      artist,
      album: views || "Full Track",
      mood: durationSec > 900 ? "Full mix" : "Song",
      artwork: `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`,
      duration: durationSec,
      durationText,
      views,
      type: "youtube",
      source: "youtube",
    });
    if (items.length >= limit * 2) break;
  }

  items.sort((a, b) => {
    const aSingle = a.duration >= 90 && a.duration <= 540 ? 0 : 1;
    const bSingle = b.duration >= 90 && b.duration <= 540 ? 0 : 1;
    return aSingle - bSingle;
  });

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
      res.writeHead(416, { "Content-Range": `bytes */${fileSize}`, "Accept-Ranges": "bytes" });
      res.end();
      return;
    }
    res.writeHead(206, {
      "Content-Type": contentType,
      "Content-Range": `bytes ${start}-${end}/${fileSize}`,
      "Content-Length": end - start + 1,
      "Accept-Ranges": "bytes",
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
  });
  if (req.method === "HEAD") { res.end(); return; }
  fs.createReadStream(filePath).pipe(res);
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

      if (reqPath === "/api/local-library") {
        const q = (reqUrl.searchParams.get("q") || "").trim().toLowerCase();
        let results = musicDir ? scanMusicDir(musicDir) : [];
        if (q) results = results.filter((t) => t.title.toLowerCase().includes(q) || t.artist.toLowerCase().includes(q));
        return sendJson(res, 200, { folder: musicDir || "", count: results.length, results });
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
