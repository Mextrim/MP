const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('Android exposes music and settings directly in the bottom navigation', () => {
  const html = fs.readFileSync('ui/index.html', 'utf8');
  for (const tab of ['home', 'radio', 'favradio', 'mymusic', 'yandex', 'settings']) {
    assert.match(html, new RegExp('<button[^>]+class="nav-item[^"]*"[^>]+id="tab-' + tab + '"'));
  }
  assert.match(html, /<!-- platform:windows -->\s*<button[^>]+id="mobileMoreButton"/);
  assert.match(html, /id="tab-yandex" aria-label="Яндекс Музыка"/);
  assert.match(html, /id="tab-settings" aria-label="Настройки"/);
});

test('navigation marks the active direct tab without requiring a More menu', () => {
  const buttons = ['home', 'yandex', 'settings'].map(tab => ({
    id: 'tab-' + tab, attrs: {},
    setAttribute(name, value) { this.attrs[name] = value; },
    removeAttribute(name) { delete this.attrs[name]; }
  }));
  const window = {};
  const document = { querySelectorAll: () => buttons, getElementById: () => null };
  vm.runInNewContext(fs.readFileSync('ui/mobile-nav.js', 'utf8'), { window, document });
  window.updateMobileNavigation('yandex');
  assert.equal(buttons[1].attrs['aria-current'], 'page');
  window.updateMobileNavigation('settings');
  assert.equal(buttons[1].attrs['aria-current'], undefined);
  assert.equal(buttons[2].attrs['aria-current'], 'page');
});
