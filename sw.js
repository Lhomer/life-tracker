/* Life Tracker service worker. Caches the app shell and its CDN libraries so the app opens offline.
 * Never caches your data: sync calls to Google (script.google.com) always go to the network. */
const VERSION = "e6b14c8a30";
const SHELL_CACHE = "lt-shell-" + VERSION;
const RUNTIME_CACHE = "lt-runtime-v1";
const SHELL = ["./", "index.html", "lt-sync.js", "trips.js", "finance.js", "finance.css", "research.js", "research.css", "manifest.webmanifest", "icons/apple-touch-icon.png", "icons/favicon-64.png", "icons/icon-192.png", "icons/icon-512.png", "icons/maskable-192.png", "icons/maskable-512.png"];
const CDN = ["https://cdnjs.cloudflare.com/ajax/libs/react/18.3.1/umd/react.production.min.js", "https://cdnjs.cloudflare.com/ajax/libs/react-dom/18.3.1/umd/react-dom.production.min.js", "https://cdn.jsdelivr.net/npm/htm@3.1.1/dist/htm.umd.js"];
const CDN_HOSTS = ["cdnjs.cloudflare.com", "cdn.jsdelivr.net", "fonts.googleapis.com", "fonts.gstatic.com"];

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const shell = await caches.open(SHELL_CACHE);
    await shell.addAll(SHELL.map((u) => new Request(u, { cache: "reload" })));
    const rt = await caches.open(RUNTIME_CACHE);
    await Promise.all(CDN.map(async (u) => {
      if (await rt.match(u)) return;
      try { const r = await fetch(u, { mode: "cors" }); if (r.ok) await rt.put(u, r); } catch (err) { /* cached on first use instead */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith("lt-shell-") && k !== SHELL_CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

async function networkFirstPage(req) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 4000);
    const res = await fetch(req, { signal: ctl.signal });
    clearTimeout(t);
    if (res.ok) cache.put("index.html", res.clone());
    return res;
  } catch (err) {
    return (await cache.match("index.html")) || (await cache.match("./")) || Response.error();
  }
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.hostname.endsWith("google.com") || url.hostname.endsWith("googleusercontent.com")) return; // sync: network only
  if (req.mode === "navigate" && url.origin === self.location.origin) { e.respondWith(networkFirstPage(req)); return; }
  if (url.origin === self.location.origin) {
    // shell files: cache first, refresh in the background
    e.respondWith((async () => {
      const cached = await caches.match(req, { ignoreSearch: true });
      const net = fetch(req).then(async (res) => { if (res.ok) (await caches.open(SHELL_CACHE)).put(req, res.clone()); return res; }).catch(() => null);
      return cached || (await net) || Response.error();
    })());
    return;
  }
  if (CDN_HOSTS.includes(url.hostname)) {
    e.respondWith((async () => {
      const cache = await caches.open(RUNTIME_CACHE);
      const cached = await cache.match(req.url);
      if (cached) return cached;
      try {
        const res = await fetch(req);
        if (res.ok || res.type === "opaque") cache.put(req.url, res.clone());
        return res;
      } catch (err) { return Response.error(); }
    })());
  }
});
