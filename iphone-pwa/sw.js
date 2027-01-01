const CACHE = 'mex-player-pwa-v35';
const FONT_AWESOME_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.7.2/';
const SHELL = ['./', './index.html', './style.css?v=2.4.6', './hls.min.js', './playback.js?v=2.4.0', './app.js?v=2.5.4', './themes.css?v=2.0.27', './winter.css', './winter.js', './winter-stage.svg', './theme-palettes.js?v=2.0.27', './theme-picker.js?v=2.0.27', './update-log.js?v=2.0.28', './update-log.css?v=2.0.28', './changelog.json', './update.js?v=2.4.1', './manifest.webmanifest', './radio-stations.json', './icon-180.png', './icon-192.png', './icon-512.png'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(async cache => {
    await cache.addAll(SHELL.map(url => new Request(url, { cache: 'reload' })));
    await cache.add(`${FONT_AWESOME_CDN}css/all.min.css`).catch(() => {});
  }));
});

self.addEventListener('message', event => {
  if (event.data && event.data.type === 'APPLY_UPDATE') self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => (key.startsWith('mex-player-iphone-') || key.startsWith('mex-player-pwa-')) && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET') return;
  if (url.origin === self.location.origin && url.pathname.endsWith('/changelog.json') && url.searchParams.has('latest')) {
    event.respondWith(fetch(request, { cache: 'no-store' }));
    return;
  }
  if (url.origin !== self.location.origin) {
    if (url.href.startsWith(FONT_AWESOME_CDN)) {
      event.respondWith((async () => {
        const cache = await caches.open(CACHE);
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response.ok && response.type !== 'opaque') await cache.put(request, response.clone());
        return response;
      })());
    }
    return;
  }
  if (request.mode === 'navigate') {
    // Prefer the published shell when online so retired sections do not reappear
    // from an older installed app. Keep the installed shell for offline use.
    event.respondWith(fetch(request, { cache: 'no-cache' })
      .then(response => response.ok ? response : caches.open(CACHE).then(cache => cache.match('./index.html')).then(cached => cached || response))
      .catch(() => caches.open(CACHE).then(cache => cache.match('./index.html')).then(cached => cached || Response.error())));
    return;
  }
  event.respondWith(caches.open(CACHE).then(cache => cache.match(request)).then(cached => cached || fetch(request).then(response => {
    if (response.ok && url.pathname.includes('/radio_logos/')) {
      const copy = response.clone();
      caches.open(CACHE).then(cache => cache.put(request, copy));
    }
    return response;
  })));
});
