const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('MP (MEX PLAYER) branding assets are wired into the shared interface', () => {
  const html = fs.readFileSync('ui/index.html', 'utf8');
  assert.ok(html.includes("<title>MP (MEX PLAYER)</title>"));
  for (const asset of ['logo.svg', 'studio.css']) {
    assert.ok(fs.existsSync('ui/' + asset));
    assert.ok(html.includes(asset));
  }
  for (const view of ['home', 'mymusic', 'yandex']) {
    assert.ok(html.includes('id="view-' + view + '"'));
  }
});

test('update endpoints use the MP (MEX PLAYER) repository', () => {
  for (const path of ['src/updater.rs', 'android/src/com/mexplayer/app/GithubUpdater.java', 'ui/app.js', 'ui/index.html']) {
    const source = fs.readFileSync(path, 'utf8');
    assert.ok(source.toLowerCase().includes('mextrim/mp'), path);
    assert.ok(!source.includes('Mextrim/Mex-Player-VK'), path);
  }
});

test('Windows, Android and web display the same application name', () => {
  for (const [path, expected] of [
    ['src/main.rs', '.with_title("MP (MEX PLAYER)")'],
    ['android-native/app/src/main/res/values/strings.xml', '>MP (MEX PLAYER)</string>'],
    ['iphone-pwa/index.html', '<title>MP (MEX PLAYER)</title>'],
    ['iphone-pwa/manifest.webmanifest', '"name": "MP (MEX PLAYER)"']
  ]) {
    assert.ok(fs.readFileSync(path, 'utf8').includes(expected), path);
  }
});
