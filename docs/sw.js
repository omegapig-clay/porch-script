// Porch Script PWA Service Worker — Network-First App Shell (always fresh updates, installable offline shell)

const CACHE_NAME = "porch-script-shell-v20261226i";
const SHELL_ASSETS = [
  "./",
  "./index.html",
  "./styles.css?v=20261226i",
  "./app.js?v=20261226i",
  "./prompts.js?v=20261226i",
  "./manifest.webmanifest?v=20261226i",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).catch(() => {})
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);

  // Never intercept cross-origin API streams (e.g., Gemini API / OpenRouter) or non-GET requests
  if (req.method !== "GET" || url.origin !== self.location.origin) {
    return;
  }

  // Network-first so new deployments always appear immediately, falling back to cache offline
  event.respondWith(
    fetch(req)
      .then((resp) => {
        if (resp && resp.status === 200) {
          const clone = resp.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
        }
        return resp;
      })
      .catch(() => caches.match(req).then((cached) => cached || caches.match("./index.html")))
  );
});
