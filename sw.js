/* CHESSZ service worker — fast repeat loads + installable PWA.
   Build script stamps the cache version and precache list so every
   deploy gets a fresh cache and old builds are dropped on activate.
   Navigations are network-first (new deploys show up immediately,
   cached shell is only an offline fallback). Hashed assets/sounds are
   cache-first. PeerJS/WebRTC traffic is never intercepted: only
   same-origin GET requests are handled. */
const CACHE = "chessz-vfzd0du";
const PRECACHE = [
  "./",
  "./assets/book-k06wnnj4.mp3",
  "./assets/chop-ff4qavn2.mp3",
  "./assets/clang-hsh98tc0.mp3",
  "./assets/clash-8dj1x2nr.mp3",
  "./assets/clash-big-ppamf8bj.mp3",
  "./assets/click-n2nxb2xm.mp3",
  "./assets/coins-v0j8662v.mp3",
  "./assets/creak-b8k4qxb8.mp3",
  "./assets/draw-xs7a5k1a.mp3",
  "./assets/index-2kyvpj2k.js",
  "./assets/index-ygfcpfpq.css",
  "./assets/latch-x9cmn661.mp3",
  "./assets/music-3erbb09w.mp3",
  "./assets/slam-28f87yb1.mp3",
  "./assets/slice-wd0hp8vg.mp3",
  "./assets/swing-big-34h9bram.mp3",
  "./assets/swing-x6ga7ntr.mp3",
  "./assets/wood-m7jz17zc.mp3",
  "./assets/wood2-747nz6h7.mp3",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/icon.svg",
  "./index.html",
  "./manifest.webmanifest"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) =>
        // Individual adds: one missing file must not kill the whole SW.
        Promise.allSettled(PRECACHE.map((url) => cache.add(url))),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // PeerJS broker etc.

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put("./index.html", copy));
          return response;
        })
        .catch(() =>
          caches.match("./index.html", { ignoreSearch: true }),
        ),
    );
    return;
  }

  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);
      // Hashed build assets never change under the same name: serve cache
      // instantly, refresh in the background for everything else.
      return cached || network;
    }),
  );
});
