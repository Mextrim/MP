const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('MP branding assets are wired into the shared interface', () => {
  const html = fs.readFileSync('ui/index.html', 'utf8');
  assert.ok(html.includes("<title>MP 2.0 (Mex Player)</title>"));
  for (const asset of ['logo.svg', 'studio.css']) {
    assert.ok(fs.existsSync('ui/' + asset));
    assert.ok(html.includes(asset));
  }
  for (const view of ['home', 'charts', 'mymusic', 'yandex']) {
    assert.ok(html.includes('id="view-' + view + '"'));
  }
});

test('update endpoints use the MP repository', () => {
  for (const path of ['src/updater.rs', 'android/src/com/mexplayer/app/GithubUpdater.java', 'ui/app.js', 'ui/index.html']) {
    const source = fs.readFileSync(path, 'utf8');
    assert.ok(source.includes('Mextrim/MP'), path);
    assert.ok(!source.includes('Mextrim/Mex-Player-VK'), path);
  }
});
