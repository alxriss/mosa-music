const CACHE_NAME = "mosa-music-v10";
const STATIC_ICONS = [
  "/manifest.json",
  "/assets/icon-192.png",
  "/assets/icon-512.png",
  "/assets/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ICONS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/music/")) return;
  if (req.headers.has("range")) return;

  // Always fetch fresh HTML/CSS/JS from network with cache bypass so phones update immediately
  if (
    req.mode === "navigate" ||
    url.pathname === "/" ||
    /\.(html|css|js)$/i.test(url.pathname)
  ) {
    event.respondWith(
      fetch(new Request(req, { cache: "no-store" })).catch(() => caches.match(req))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => cached || fetch(req))
  );
});
