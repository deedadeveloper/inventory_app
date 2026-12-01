// App-shell cache only. API responses are NEVER cached here:
// /api/* is live inventory data, and a cached response would serve
// stale stock levels and movement history after the data changed.
const CACHE_NAME = "angelas-inventory-v3";
const APP_FILES = ["./", "./index.html", "./app.js", "./manifest.webmanifest", "./icon.svg"];

function isAppShell(request) {
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return false;
  // "./" and "./index.html" both resolve to "/"
  const path = url.pathname === "/" ? "./" : `.${url.pathname}`;
  return APP_FILES.includes(path);
}

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  // Deletes the old v2 cache, which may contain cached /api/* responses.
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  // API calls always go straight to the network, never the cache.
  if (url.pathname.startsWith("/api/")) return;
  if (!isAppShell(request)) return;
  event.respondWith(caches.match(request).then(cached => {
    if (cached) return cached;
    return fetch(request).then(response => {
      if (response && response.ok) {
        const copy = response.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(request, copy));
      }
      return response;
    }).catch(() => {
      if (request.mode === "navigate") return caches.match("./index.html");
      throw new Error("This resource is not available offline.");
    });
  }));
});
