const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const read = path => fs.readFileSync(path, 'utf8');

test('VK charts are absent from shipped interfaces and routes', () => {
  for (const path of [
    'ui/index.html', 'ui/app.js', 'ui/mobile-nav.js',
    'src/main.rs', 'src/native.rs', 'src/native_api.rs',
    'android/src/com/mexplayer/app/LocalServer.java',
    'iphone-pwa/index.html', 'iphone-pwa/app.js',
    'rust-android/assets/www/index.html', 'rust-android/assets/www/app.js',
    'rust-android/src/lib.rs', 'rust-android/ui-wasm/src/main.rs',
  ]) {
    assert.doesNotMatch(read(path), /vk.?charts|charts.?vk|loadVkCharts|vk_charts|audio\.getPopular|чарты vk/i, path);
  }
});

test('Android updates retain verified downloads and system installation', () => {
  const updater = read('android/src/com/mexplayer/app/GithubUpdater.java');
  assert.match(updater, /SHA-256/);
  assert.match(updater, /getApkContentsSigners/);
  assert.match(updater, /ACTION_INSTALL_PACKAGE|ACTION_VIEW/);
  assert.match(read('android-native/app/src/main/AndroidManifest.xml'), /REQUEST_INSTALL_PACKAGES/);
  assert.match(read('ui/app.js'), /scheduleAutoUpdate/);
});
