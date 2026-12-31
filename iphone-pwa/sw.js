const CACHE = 'mex-player-pwa-v27';
const FONT_AWESOME_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.7.2/';
const SHELL = ['./', './index.html', './style.css?v=2.4.5', './hls.min.js', './playback.js?v=2.4.0', './app.js?v=2.5.1', './yandex-config.js', './yandex.js?v=3', './offline-library.js', './themes.css', './theme-palettes.js', './theme-picker.js', './update-log.js', './changelog.json', './update.js?v=2.4.0', './manifest.webmanifest', './radio-stations.json', './icon-180.png', './icon-192.png', './icon-512.png'];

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
    event.respondWith(caches.open(CACHE).then(cache => cache.match('./index.html'))
      .then(cached => cached || fetch(request)));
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
