const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('Yandex embed accepts only supported Yandex URLs', () => {
  const source = fs.readFileSync('iphone-pwa/yandex.js', 'utf8');
  const start = source.indexOf('function ymEmbedUrl(');
  const end = source.indexOf('function ymOpenEmbed(', start);
  const parse = vm.runInNewContext('(' + source.slice(start, end).trim() + ')', { URL });
  assert.equal(parse('https://music.yandex.ru/album/123/track/456'), 'https://music.yandex.ru/iframe/#track/456/123');
  assert.equal(parse('<iframe src="https://music.yandex.ru/iframe/#track/456/123"></iframe>'), 'https://music.yandex.ru/iframe/#track/456/123');
  assert.equal(parse('https://music.yandex.ru.evil.example/iframe/#track/456/123'), '');
  assert.equal(parse('<iframe src="javascript:alert(1)"></iframe>'), '');
  assert.equal(parse('https://music.yandex.ru/other'), '');
});

test('bridge rejects foreign origins and resolves a library page without fetching audio', async () => {
  const { default: worker } = await import('../yandex-worker/worker.js');
  const env = { ALLOWED_ORIGIN: 'https://mextrim.github.io' };
  const denied = await worker.fetch(new Request('https://worker.example/v1/config', {
    headers: { Origin: 'https://other.example' }
  }), env);
  assert.equal(denied.status, 403);
  const originalFetch = global.fetch;
  const calls = [];
  global.fetch = async (url, options) => {
    calls.push([String(url), options]);
    const path = new URL(url).pathname;
    const result = path === '/account/status' ? { account: { uid: 42, displayName: 'Listener' } }
      : path.includes('/likes/tracks') ? { library: { tracks: [{ id: 1, albumId: 2 }] } }
      : path === '/tracks' ? [{ id: 1, title: 'Song', artists: [{ name: 'Artist' }], albums: [{ id: 2 }] }] : null;
    assert.ok(result, path);
    return Response.json({ result });
  };
  try {
    const response = await worker.fetch(new Request('https://worker.example/v1/library', {
      method: 'POST', headers: { Origin: env.ALLOWED_ORIGIN, Authorization: 'Bearer test-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ offset: 0 })
    }), env);
    const data = await response.json();
    assert.equal(data.tracks[0].title, 'Song');
    assert.equal(data.tracks[0].albumId, '2');
    assert.equal(data.nextOffset, -1);
    assert.ok(calls.every(([url]) => url.startsWith('https://api.music.yandex.net/')));
    assert.equal(calls[0][1].headers.Authorization, 'OAuth test-token');
  } finally { global.fetch = originalFetch; }
});
