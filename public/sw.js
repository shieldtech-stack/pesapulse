/* PesaPulse service worker.
 *
 * Purpose:
 *  - Gives the app a fetch handler so every browser (including older Chrome
 *    builds) treats it as installable.
 *  - Caches only immutable build assets (/_next/static/*), which have
 *    content-hashed names, so a deploy can never serve stale HTML or data.
 *  - Everything else (navigation, Supabase calls) goes straight to the
 *    network untouched.
 */

const CACHE_NAME = "pesapulse-static-v1";
const STATIC_PREFIX = "/_next/static/";

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)));
      await self.clients.claim();
    })()
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith(STATIC_PREFIX)) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(request);
      if (cached) return cached;

      const response = await fetch(request);
      if (response.ok) await cache.put(request, response.clone());
      return response;
    })()
  );
});
