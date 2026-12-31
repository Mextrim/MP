const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const palettes = require('../ui/theme-palettes.json');

test('new themes are available in every shipped interface', () => {
  const ids = ['vice', 'voxel', 'neon-city', 'minimal'];
  for (const id of ids) {
    assert.ok(palettes.some(p => p.id === id), id);
    for (const file of ['ui/themes.css', 'iphone-pwa/themes.css', 'rust-android/assets/www/themes.css', 'rust-android/ui-wasm/themes.css'])
      assert.ok(fs.readFileSync(file, 'utf8').includes('data-theme="' + id + '"'), file + ': ' + id);
  }
  for (const folder of ['ui', 'rust-android/assets/www']) {
    const html = fs.readFileSync(folder + '/index.html', 'utf8');
    assert.ok(html.indexOf('theme-palettes.js') < html.indexOf('app.js?'), folder);
    const app = fs.readFileSync(folder + '/app.js', 'utf8');
    assert.match(app, /MPThemePalettes/);
    assert.match(app, /palette\.bg, palette\.light/);
  }
  const sw = fs.readFileSync('iphone-pwa/sw.js', 'utf8');
  for (const asset of ['theme-palettes.js?v=2.0.27', 'theme-picker.js?v=2.0.27', 'themes.css?v=2.0.27'])
    assert.ok(sw.includes(asset), asset);
});
