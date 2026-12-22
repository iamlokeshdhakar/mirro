// Lets boards that were opened before open again without a connection.
//
// It stores only the page itself: HTML and build files. A board's content is never kept here.
// That is in IndexedDB, managed by Yjs, so there is one local copy of it and not two.

const PAGES = "mirro-pages-v1";
const FILES = "mirro-files-v1";
const MAX_FILES = 300;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/_next/static/")) event.respondWith(fromCacheFirst(request));
  else if (request.mode === "navigate" && url.pathname.startsWith("/board/")) {
    event.respondWith(fromNetworkFirst(request));
  }
});

/** Build files have their hash in the name, so a stored one is never out of date. */
async function fromCacheFirst(request) {
  const cache = await caches.open(FILES);
  const stored = await cache.match(request);
  if (stored) return stored;
  const response = await fetch(request);
  if (response.ok) {
    await cache.put(request, response.clone());
    const keys = await cache.keys(); // oldest first
    await Promise.all(
      keys.slice(0, Math.max(0, keys.length - MAX_FILES)).map((k) => cache.delete(k)),
    );
  }
  return response;
}

/** The newest page when online, and the last one seen when offline. All boards share one page. */
async function fromNetworkFirst(request) {
  const cache = await caches.open(PAGES);
  const path = "/board";
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(path, response.clone());
    return response;
  } catch (error) {
    const stored = await cache.match(path);
    if (stored) return stored;
    throw error;
  }
}
