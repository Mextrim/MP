const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('favorite identity distinguishes providers and VK owners', () => {
  const source = fs.readFileSync('ui/app.js', 'utf8');
  const fn = source.slice(source.indexOf('function sameFavoriteTrack('), source.indexOf('function isFavoriteTrack('));
  const ctx = vm.createContext({});
  vm.runInContext(fn, ctx);
  const same = ctx.sameFavoriteTrack;
  assert.equal(same({ source: 'vk', id: 5, owner_id: 1 }, { source: 'vk', id: '5', owner_id: '1' }), true);
  assert.equal(same({ source: 'vk', id: 5, owner_id: 1 }, { source: 'vk', id: 5, owner_id: 2 }), false);
  assert.equal(same({ source: 'vk', id: 5 }, { source: 'yandex', id: 5 }), false);
});

test('Yandex bridge adds and removes a validated track for the authenticated account', async () => {
  const { default: worker } = await import('../yandex-worker/worker.js');
  const original = global.fetch;
  const calls = [];
  try {
    global.fetch = async (url, options) => {
      calls.push([String(url), options]);
      return Response.json({ result: String(url).endsWith('/account/status') ? { account: { uid: 123 } } : 1 });
    };
    for (const liked of [true, false]) {
      const request = new Request('https://bridge.example/v1/like', {
        method: 'POST', headers: { Origin: 'https://mextrim.github.io', Authorization: 'Bearer test', 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: '456', albumId: '789', liked })
      });
      assert.equal((await worker.fetch(request, {})).status, 200);
      const [url, options] = calls.at(-1);
      assert.equal(url, 'https://api.music.yandex.net/users/123/likes/tracks/' + (liked ? 'add-multiple' : 'remove'));
      assert.equal(options.body.get('track-ids'), '456:789');
    }
    const invalid = new Request('https://bridge.example/v1/like', {
      method: 'POST', headers: { Origin: 'https://mextrim.github.io', Authorization: 'Bearer test', 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: '../bad', liked: true })
    });
    assert.equal((await worker.fetch(invalid, {})).status, 400);
  } finally { global.fetch = original; }
});
