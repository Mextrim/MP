const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('web app contains no Yandex Music integration or cached assets', () => {
  for (const file of fs.readdirSync('iphone-pwa')) {
    if (!/\.(html|js|css|json|md|webmanifest)$/i.test(file)) continue;
    const fullPath = path.join('iphone-pwa', file);
    if (!fs.statSync(fullPath).isFile()) continue;
    assert.doesNotMatch(fs.readFileSync(fullPath, 'utf8'), /yandex|яндекс|ymQueue|ymEmbed/i, file);
  }
  for (const file of ['yandex.js', 'yandex-config.js'])
    assert.equal(fs.existsSync('iphone-pwa/' + file), false);
  const html = fs.readFileSync('iphone-pwa/index.html', 'utf8');
  assert.deepEqual([...html.matchAll(/data-view="([^"]+)"/g)].map(match => match[1]), ['radio', 'favorites', 'vk']);
});

test('web navigation uses the published shell online and the installed shell offline', async () => {
  let onFetch, offline = false;
  const onlineShell = { ok: true, source: 'network' };
  const offlineShell = { ok: true, source: 'cache' };
  vm.runInNewContext(fs.readFileSync('iphone-pwa/sw.js', 'utf8'), {
    URL,
    self: { location: { origin: 'https://mextrim.github.io' }, addEventListener(type, fn) { if (type === 'fetch') onFetch = fn; } },
    fetch: async () => { if (offline) throw Error('offline'); return onlineShell; },
    caches: { open: async () => ({ match: async () => offlineShell }) },
    Response: { error: () => ({ source: 'error' }) }
  });
  async function navigate() {
    let response;
    onFetch({
      request: { url: 'https://mextrim.github.io/MP/', method: 'GET', mode: 'navigate' },
      respondWith(promise) { response = promise; }
    });
    return response;
  }
  assert.equal(await navigate(), onlineShell);
  offline = true;
  assert.equal(await navigate(), offlineShell);
});
