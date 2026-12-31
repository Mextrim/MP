const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

async function createApp(pages) {
  const elements = new Map();
  const requests = [];
  const rendered = [];
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      style: {}, hidden: true, disabled: false, textContent: '', innerHTML: '',
      addEventListener() {}
    });
    return elements.get(id);
  };
  const context = vm.createContext({
    LOCAL_API_BASE: 'http://127.0.0.1:37502',
    document: { getElementById: element, addEventListener() {} },
    fetch: async url => {
      requests.push(url);
      const path = new URL(url).pathname;
      const offset = new URL(url).searchParams.get('offset');
      const data = path.endsWith('/session') ? { ok: true, connected: false } : pages[offset];
      return { ok: true, json: async () => data };
    },
    renderTrackList: tracks => rendered.push(tracks.map(t => t.yandexId)),
    getFallbackCover: () => 'cover',
    AbortController, setTimeout, clearTimeout
  });
  vm.runInContext(fs.readFileSync('ui/yandex.js', 'utf8'), context);
  await new Promise(resolve => setImmediate(resolve));
  return { context, element, requests, rendered, run: code => vm.runInContext(code, context) };
}

test('loads the first page and requests the next page on demand', async () => {
  const app = await createApp({
    0: { ok: true, tracks: [{ yandexId: '1' }], total: 2, nextOffset: 40 },
    40: { ok: true, tracks: [{ yandexId: '2' }], total: 2, nextOffset: -1 }
  });
  await app.run('loadYandexLibrary()');
  assert.equal(app.element('yandexMoreButton').hidden, false);
  await app.run('loadMoreYandexLibrary()');
  assert.equal(app.element('yandexMoreButton').hidden, true);
  assert.equal(app.run('yandexLibrary.length'), 2);
  assert.equal(app.requests.filter(r => r.includes('library?')).length, 2);
});

test('liked IDs cover unloaded pages without skipping their tracks', async () => {
  const app = await createApp({
    0: { ok: true, tracks: [{ yandexId: '1' }], likedIds: ['1', '2'], nextOffset: 40 },
    40: { ok: true, tracks: [{ yandexId: '2' }], likedIds: [], nextOffset: -1 }
  });
  await app.run('loadYandexLibrary()');
  assert.equal(app.run("yandexLikedIds.has('2')"), true);
  await app.run('loadMoreYandexLibrary()');
  assert.equal(app.run('yandexLibrary.length'), 2);
});

test('supports the desktop response and exposes expired sessions', async () => {
  const app = await createApp({ 0: { ok: true, tracks: [{ yandexId: '1' }] } });
  await app.run('loadYandexLibrary()');
  assert.equal(app.element('yandexMoreButton').hidden, true);
  const expired = await createApp({ 0: { ok: false, error: 'auth_required' } });
  await expired.run('loadYandexLibrary()');
  assert.equal(expired.element('yandexAuth').style.display, '');
  assert.equal(expired.element('yandexMoreButton').hidden, true);
});

test('collection controls follow account state and play loaded tracks', async () => {
  const app = await createApp({ 0: { ok: true, tracks: [{ yandexId: '1' }, { yandexId: '2' }], total: 25 } });
  assert.equal(app.element('yandexCollectionControls').hidden, true);
  app.run("setYandexAccount(true, 'Listener')");
  await app.run('loadYandexLibrary()');
  assert.equal(app.element('yandexCollectionControls').hidden, false);
  assert.equal(app.element('yandexLibraryCount').textContent, '25');
  const played = [];
  app.context.isShuffle = false;
  app.context.isTrackPlayable = () => true;
  app.context.toggleShuffle = () => { app.context.isShuffle = !app.context.isShuffle; };
  const library = app.run('yandexLibrary');
  app.context.playTrack = (track, list) => {
    assert.equal(list, library);
    played.push([track.yandexId, list.length]);
  };
  app.run('playYandexLibrary(false)');
  app.run('playYandexLibrary(true)');
  assert.deepEqual(played[0], ['1', 2]);
  assert.equal(played[1][1], 2);
  assert.equal(app.context.isShuffle, true);
});
