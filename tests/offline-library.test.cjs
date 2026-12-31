const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('ui/offline-library.js', 'utf8');
test('all web clients use the same local library', () => {
  for (const path of ['iphone-pwa/offline-library.js', 'rust-android/assets/www/offline-library.js'])
    assert.equal(fs.readFileSync(path, 'utf8'), source);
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
