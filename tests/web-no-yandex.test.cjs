const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('web app contains no Yandex Music integration or cached assets', () => {
  for (const file of ['index.html', 'app.js', 'offline-library.js', 'style.css', 'sw.js', 'changelog.json', 'README.md']) {
    assert.doesNotMatch(fs.readFileSync('iphone-pwa/' + file, 'utf8'), /yandex|яндекс|ymQueue|ymEmbed/i, file);
  }
  for (const file of ['yandex.js', 'yandex-config.js'])
    assert.equal(fs.existsSync('iphone-pwa/' + file), false);
});
