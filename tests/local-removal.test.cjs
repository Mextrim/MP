const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('shipped interfaces do not offer local file import', () => {
  for (const file of ['ui/index.html', 'rust-android/assets/www/index.html', 'iphone-pwa/index.html']) {
    const html = fs.readFileSync(file, 'utf8');
    for (const selector of ['id="tab-local"', 'id="view-local"', 'id="localView"', 'id="fileInput"', 'id="localFiles"']) {
      assert.ok(!html.includes(selector), file + ': ' + selector);
    }
  }
});

test('Android does not request access to the device music library', () => {
  for (const file of ['android/AndroidManifest.xml', 'android-native/app/src/main/AndroidManifest.xml', 'rust-android/build-android.sh']) {
    const content = fs.readFileSync(file, 'utf8');
    assert.ok(!content.includes('READ_MEDIA_AUDIO'), file);
    assert.ok(!content.includes('READ_EXTERNAL_STORAGE'), file);
  }
});
