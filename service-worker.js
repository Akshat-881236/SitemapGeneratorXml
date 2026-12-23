/* =========================================================
   SERVICE WORKER
   Sitemap Generator PWA
   Frontend-only | Future-ready
========================================================= */

/* ===============================
   VERSIONING
   (Change version to trigger update)
=============================== */
const SW_VERSION = "v2.1.7";
const CACHE_NAME = `sitemap-generator-${SW_VERSION}`;

/* ===============================
   CORE FILES (APP SHELL)
   Add/remove carefully
=============================== */
const APP_SHELL = [
  "./",
  "./index.htm",
  "./sg-cloud-sync.js",
  "./manifest.json",
  "./seoLoader.js",
  "./pwa.js"
];

/* =========================================================
   INSTALL
   - Cache core files
========================================================= */
self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => {
      return cache.addAll(APP_SHELL).catch(() => {});
    })
  );

  // Activate immediately (important for updates)
  self.skipWaiting();
});

/* =========================================================
   ACTIVATE
   - Clean old caches
   - Notify clients about update
========================================================= */
self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys.map(key => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
        })
      )
    )
  );

  // Take control immediately
  self.clients.claim();

  // Notify open tabs that SW is updated
  notifyClients({ type: "SW_UPDATED", version: SW_VERSION });
});

/* =========================================================
   FETCH STRATEGY
   - Network First for fresh updates, Cache fallback offline
========================================================= */
self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(req)
      .then(networkRes => {
        if (networkRes && networkRes.ok) {
          const copy = networkRes.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(req, copy)).catch(() => {});
        }
        return networkRes;
      })
      .catch(() => caches.match(req).then(c => c || offlineFallback(req)))
  );
});

/* =========================================================
   OFFLINE FALLBACK
   (Extendable in future)
========================================================= */
function offlineFallback(request) {
  if (request.destination === "document") {
    return caches.match("/SitemapGeneratorXml/index.htm");
  }
  return new Response("", { status: 503, statusText: "Offline" });
}

/* =========================================================
   UPDATE / MESSAGE CHANNEL
   Used by future pwa.js
========================================================= */
self.addEventListener("message", event => {
  if (!event.data) return;

  if (event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

/* =========================================================
   CLIENT NOTIFICATION HELPER
========================================================= */
function notifyClients(message) {
  self.clients.matchAll({ includeUncontrolled: true }).then(clients => {
    clients.forEach(client => {
      client.postMessage(message);
    });
  });
}