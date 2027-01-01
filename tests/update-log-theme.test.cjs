const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const palettes = require('../ui/theme-palettes.json');

function rgb(hex) { return hex.slice(1).match(/../g).map(v => parseInt(v, 16)); }
function luminance(values) {
  const c = values.map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  return .2126 * c[0] + .7152 * c[1] + .0722 * c[2];
}
function contrast(a, b) {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
}
test('release notes remain readable on every theme surface', () => {
  for (const p of palettes) {
    const surface = rgb(p.surface), accent = rgb(p.accent);
    const tint = surface.map((v, i) => .88 * v + .12 * accent[i]);
    for (const background of [surface, tint]) {
      for (const text of [p.text, p.muted])
        assert.ok(contrast(rgb(text), background) >= 4.5, p.id + ' ' + text);
    }
  }
});
test('release dialog styles and assets are shipped on each platform', () => {
  const css = fs.readFileSync('ui/update-log.css', 'utf8');
  for (const dir of ['ui', 'rust-android/assets/www', 'iphone-pwa']) {
    assert.equal(fs.readFileSync(dir + '/update-log.css', 'utf8'), css);
    assert.match(fs.readFileSync(dir + '/index.html', 'utf8'), /update-log\.css\?v=/);
  }
  assert.match(css, /--log-surface:var\(--bg-card/);
  assert.match(css, /\.mp-log-scroll\s*\{[^}]*overflow:auto/s);
});
