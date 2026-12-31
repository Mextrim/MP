const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('ui/offline-library.js', 'utf8');
test('Android shares the local library and PWA supports VK links only', () => {
  assert.equal(fs.readFileSync('rust-android/assets/www/offline-library.js', 'utf8'), source);
  const web = fs.readFileSync('iphone-pwa/offline-library.js', 'utf8');
  assert.doesNotMatch(web, /yandex|яндекс/i);
  assert.match(web, /source === 'vk'/);
});
test('linked tracks are scoped to their provider and VK owner', () => {
  const code = source.slice(source.indexOf('const key ='), source.indexOf('const db ='));
  const key = vm.runInNewContext(code + '\nkey');
  assert.equal(key({ source: 'vk', owner_id: -1, id: 12 }), 'vk:-1:12');
  assert.notEqual(key({ source: 'vk', owner_id: -2, id: 12 }), 'vk:-1:12');
  assert.equal(key({ source: 'yandex', yandexId: '12' }), 'ym:12');
  assert.equal(key({ source: 'radio', id: 12 }), '');
  assert.equal(key({ source: 'yandex' }), '');
});
