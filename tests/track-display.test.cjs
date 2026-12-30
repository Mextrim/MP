const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function functionFrom(file, name, next, context) {
  const source = fs.readFileSync(file, 'utf8');
  const start = source.indexOf('function ' + name + '(');
  const end = source.indexOf(next, start);
  assert.ok(start >= 0 && end > start);
  return vm.runInNewContext(source.slice(start, end) + '\n' + name, context);
}

test('VK metadata keeps the best available cover and does not invent a duration', () => {
  const map = functionFrom('ui/app.js', 'mapVkApiTrack', '\nfunction isTrackInMyMusic',
    { favoriteTracks: [], getFallbackCover: () => 'fallback' });
  const track = map({ id: 12, owner_id: -5, title: 'Song', artist: 'Artist',
    album: { title: 'Album', thumb: { photo_68: 'small', photo_600: 'large' } } }, 0);
  assert.equal(track.cover, 'large');
  assert.equal(track.album, 'Album');
  assert.equal(track.duration, 0);
  assert.equal(track.source, 'vk');
});

test('Yandex metadata has readable fallbacks and keeps its stream identity', () => {
  const map = functionFrom('ui/yandex.js', 'mapYandexTrack', '\nfunction setYandexAccount',
    { LOCAL_API_BASE: 'http://localhost', getFallbackCover: () => 'fallback', encodeURIComponent });
  const track = map({ yandexId: '123', title: '', artist: '', cover: '' });
  assert.equal(track.title, 'Без названия');
  assert.equal(track.cover, 'fallback');
  assert.equal(track.source, 'yandex');
  assert.match(track.src, /id=123/);
});

test('identical titles from different sources or IDs do not share the playing state', () => {
  const match = functionFrom('ui/app.js', 'isTrackMatchingCurrent', '\nfunction updateActiveRows',
    { currentTrack: { id: 1, source: 'vk', title: 'Song', artist: 'Artist', owner_id: 2 } });
  assert.equal(match({ id: 1, source: 'yandex' }), false);
  assert.equal(match({ id: 2, source: 'vk', title: 'Song', artist: 'Artist' }), false);
  assert.equal(match({ id: 1, source: 'vk', owner_id: 3 }), false);
  assert.equal(match({ id: '1', source: 'vk', owner_id: 2 }), true);
});
