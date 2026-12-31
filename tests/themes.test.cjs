const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const palettes = require('../ui/theme-palettes.json');

function luminance(hex) {
  const rgb = hex.slice(1).match(/../g).map(v => parseInt(v, 16) / 255)
    .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}
function contrast(a, b) {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
test('theme palettes have unique IDs and readable text on all surfaces', () => {
  assert.equal(new Set(palettes.map(p => p.id)).size, palettes.length);
  for (const p of palettes) {
    for (const key of ['bg', 'sidebar', 'surface', 'raised', 'input', 'player', 'text', 'muted', 'accent', 'accent2'])
      assert.match(p[key], /^#[0-9a-f]{6}$/i, p.id + ' ' + key);
    for (const bg of ['bg', 'sidebar', 'surface', 'raised', 'input', 'player'])
      for (const fg of ['text', 'muted'])
        assert.ok(contrast(p[fg], p[bg]) >= 4.5, p.id + ' ' + fg + '/' + bg);
  }
});
test('all web and Android styles include every theme', () => {
  for (const file of ['ui/themes.css', 'iphone-pwa/themes.css', 'rust-android/ui-wasm/themes.css']) {
    const css = fs.readFileSync(file, 'utf8');
    for (const p of palettes) assert.ok(css.includes('data-theme="' + p.id + '"'), file + ': ' + p.id);
  }
  assert.equal(fs.readFileSync('ui/themes.css', 'utf8'), fs.readFileSync('rust-android/assets/www/themes.css', 'utf8'));
});
