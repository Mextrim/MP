const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('MP branding assets are wired into the shared interface', () => {
  const html = fs.readFileSync('ui/index.html', 'utf8');
  assert.match(html, /<title>MP \(MEX PLAYER\)<\/title>/);
  for (const asset of ['logo.svg', 'studio.css', 'studio-disc.svg']) {
    assert.ok(fs.existsSync('ui/' + asset));
    assert.ok(html.includes(asset));
  }
  for (const view of ['home', 'charts', 'mymusic', 'yandex']) {
    assert.ok(html.includes('id="view-' + view + '"'));
  }
});
