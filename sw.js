/* =========================================================================
   Word Nerd — service worker

   Cache-first strategy over a versioned cache. Precaches the app shell and the
   dictionary on install so the app works fully offline after the first visit.
   Old caches are removed on activate.

   All URLs are RELATIVE to the service worker's scope, so this works correctly
   under a GitHub Pages project subpath (https://<user>.github.io/<repo>/).
   Bump CACHE_VERSION whenever any precached asset changes.
   ========================================================================= */

const CACHE_VERSION = "v1";
const CACHE_NAME = `word-nerd-${CACHE_VERSION}`;

// Relative to the SW scope (the directory the SW is served from).
const APP_SHELL = [
  "./",
  "index.html",
  "styles.css",
  "app.js",
  "manifest.webmanifest",
  "data/dictionary.json",
  "icons/icon-192.png",
  "icons/icon-512.png",
];

// ----- Install: precache the app shell ----------------------------------
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

// ----- Activate: drop old caches -----------------------------------------
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("word-nerd-") && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

// ----- Fetch: cache-first, fall back to network --------------------------
self.addEventListener("fetch", (event) => {
  const { request } = event;

  // Only handle GET requests from our own origin.
  if (request.method !== "GET") return;
  if (new URL(request.url).origin !== self.location.origin) return;

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;

      return fetch(request)
        .then((response) => {
          // Cache successful, basic (same-origin) responses for next time.
          if (response && response.ok && response.type === "basic") {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => {
          // Offline and not cached: for navigations, serve the app shell.
          if (request.mode === "navigate") {
            return caches.match("index.html");
          }
          return Response.error();
        });
    })
  );
});
