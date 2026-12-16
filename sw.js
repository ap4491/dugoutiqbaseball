/* DugoutIQ service worker — offline-capable app shell.
   Strategy: NETWORK-FIRST for code & pages (always fresh when online,
   cache fallback offline). CACHE-FIRST for static assets (icons, fonts, CDN). */
const CACHE = "dugoutiq-v282-GD5";
const ASSETS = [
  "./",
  "./index.html",
  "./spectate.html",
  "./app.js",
  "./game-day/BarlowCondensed_700Bold.ttf",
  "./game-day/BarlowCondensed_700Bold_Italic.ttf",
  "./game-day/Inter_400Regular.ttf",
  "./game-day/Inter_700Bold.ttf",
  "./game-day/app.css",
  "./game-day/barlow-condensed-OFL.txt",
  "./game-day/fans.css",
  "./game-day/inter-OFL.txt",
  "./game-day/park.svg",
  "./game-day/plate.svg",
  "./game-day/team0.svg",
  "./game-day/team1.svg",
  "./manifest.json",
  "./icon-192.png",
  "./logo.png",
  "./icon-512.png",
  "https://unpkg.com/react@18.3.1/umd/react.production.min.js",
  "https://unpkg.com/react-dom@18.3.1/umd/react-dom.production.min.js"
];

// paths that must always be fresh when the network is available
const FRESH = /(\/$|\.html$|app\.js$|\/game-day\/.*\.css$)/;

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  // Never touch the live relay — spectators must always get fresh data.
  if (e.request.url.includes("/.netlify/functions/")) return;
  if (e.request.method !== "GET") return;

  const url = new URL(e.request.url);
  const wantsFresh = e.request.mode === "navigate" || (url.origin === location.origin && FRESH.test(url.pathname));

  if (wantsFresh) {
    // network-first: fresh when online, cached shell offline
    e.respondWith(
      fetch(e.request)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(e.request, copy));
          }
          return res;
        })
        .catch(() =>
          caches.match(e.request).then((hit) => hit || caches.match("./index.html"))
        )
    );
    return;
  }

  // cache-first for static assets
  e.respondWith(
    caches.match(e.request).then(
      (hit) =>
        hit ||
        fetch(e.request).then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(e.request, copy));
          }
          return res;
        }).catch(() => caches.match("./index.html"))
    )
  );
});
