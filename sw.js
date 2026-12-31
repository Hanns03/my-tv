/* My TV offline cache. Bump CACHE when files change. */
const CACHE = 'tv-1.2.0';
const FILES = ['./', 'index.html', 'app.css', 'app.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('tv-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
const PICS = 'mytv-posters';
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const u = new URL(e.request.url);
  if (u.hostname === 'static.tvmaze.com' || u.hostname === 'image.tmdb.org' || (u.hostname === 'www.themoviedb.org' && u.pathname.endsWith('.svg'))) { // posters: keep a copy so they show offline
    e.respondWith(caches.open(PICS).then(c => c.match(e.request.url).then(hit => hit || fetch(e.request).then(r => {
      if (r.ok || r.type === 'opaque') c.put(e.request.url, r.clone()).then(() => c.keys()).then(k => { if (k.length > 120) c.delete(k[0]); }).catch(() => {});
      return r;
    }))));
    return;
  }
  if (u.origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html')))
  );
});
