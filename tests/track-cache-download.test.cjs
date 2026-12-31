const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const read = path => fs.readFileSync(path, 'utf8');
const cache = read('ui/android-track-cache.js');

test('Android cache identities include the VK owner and Yandex id', () => {
  const start = cache.indexOf('  function key(');
  const end = cache.indexOf('  function urlFor(', start);
  const key = vm.runInNewContext(cache.slice(start, end) + '\nkey');
  assert.equal(key({source:'vk', owner_id:-1, id:12}), 'vk_-1_12');
  assert.notEqual(key({source:'vk', owner_id:-2, id:12}), 'vk_-1_12');
  assert.equal(key({source:'yandex', yandexId:'12'}), 'ym_12');
  assert.equal(key({source:'yandex', yandexId:'../12'}), '');
  assert.equal(key({source:'radio', id:12}), '');
});

test('cached HLS and MP3 use local playback endpoints', () => {
  const start = cache.indexOf('  function key(');
  const end = cache.indexOf('  async function request(', start);
  const api = vm.runInNewContext("const records = new Map(), endpoint = '/api/track_cache';" +
    cache.slice(start, end) + '\n({key, urlFor, records})');
  const t = {source:'yandex', yandexId:'12'};
  assert.equal(api.urlFor(t), '');
  api.records.set(api.key(t), {format:'hls'});
  assert.equal(api.urlFor(t), '/api/track_cache/hls/ym_12/index.m3u8');
  api.records.set(api.key(t), {format:'mp3'});
  assert.equal(api.urlFor(t), '/api/track_cache/stream?key=ym_12');
});

test('platforms separate device cache from Windows collection downloads', () => {
  const html = read('ui/index.html');
  const blocks = [...html.matchAll(/<!-- platform:(\w+) -->([\s\S]*?)<!-- \/platform:\1 -->/g)];
  assert.ok(blocks.some(([, p, body]) => p === 'android' && body.includes('android-track-cache.js')));
  assert.ok(blocks.some(([, p, body]) => p === 'windows' && body.includes('downloadYandexCollection')));
  assert.match(read('ui/app.js'), /downloadTrackCollection\(activeVkPlaylistTracks/);
  assert.match(read('src/main.rs'), /yandex::download_url/);
  assert.match(read('build.rs'), /"\/android-track-cache.js"/);
  assert.doesNotMatch(read('iphone-pwa/index.html'), /src=.*offline-library/);
});
