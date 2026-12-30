const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

for (const path of ['ui/app.js', 'rust-android/assets/www/app.js']) {
  test(path + ' rejects stored local tracks and permits music streams', () => {
    const source = fs.readFileSync(path, 'utf8');
    const start = source.indexOf('function isLocalTrack(');
    assert.ok(start >= 0);
    const end = source.indexOf('\n}', start) + 2;
    const isLocalTrack = vm.runInNewContext('(' + source.slice(start, end) + ')');
    for (const track of [
      {id: 'local-123'}, {id: 'custom_123'}, {source: 'local'},
      {src: 'file:///music/song.mp3'}, {src: 'content://media/1'},
      {src: 'blob:example'}, {src: 'C:\\Music\\song.mp3'},
      {src: '/storage/emulated/0/Music/song.mp3'},
      {src: '/api/cache_file?id=1'}
    ]) assert.equal(isLocalTrack(track), true, JSON.stringify(track));
    for (const track of [
      {id: '123', source: 'yandex', src: '/api/yandex/stream?id=123'},
      {id: '123', source: 'vk', src: 'https://example.com/audio.mp3'}
    ]) assert.equal(isLocalTrack(track), false);
  });
}
