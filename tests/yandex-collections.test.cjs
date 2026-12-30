const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('opening a Yandex album loads its tracks and starts the album queue', async () => {
  const elements = new Map();
  const document = {
    addEventListener() {},
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, { style: {}, textContent: '', addEventListener() {} });
      return elements.get(id);
    }
  };
  let requested = '', rendered, played;
  const context = vm.createContext({
    document, URLSearchParams, LOCAL_API_BASE: 'http://127.0.0.1:37456',
    getFallbackCover: () => 'fallback', toggleShuffle() {}, isShuffle: false,
    renderCollectionShelf() {},
    renderTrackList: (tracks, target) => { rendered = { tracks, target }; },
    playTrack: (track, queue) => { played = { track, queue }; },
  });
  vm.runInContext(fs.readFileSync('ui/yandex.js', 'utf8'), context);
  context.mockRequest = async path => {
    requested = path;
    return { tracks: [{ yandexId: '123', title: 'Track' }] };
  };
  vm.runInContext('yandexRequest = mockRequest', context);
  await vm.runInContext("openYandexCollection({type:'album', id:'42', title:'Album'}, true)", context);
  assert.match(requested, /^collection\?type=album&id=42/);
  assert.equal(rendered.target, 'yandexCollectionTracks');
  assert.equal(played.track.yandexId, '123');
  assert.equal(played.queue.length, 1);
});
