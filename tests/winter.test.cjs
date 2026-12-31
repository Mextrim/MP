const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { isWinterSeason, winterEnabled } = require('../ui/winter.js');

test('winter mode follows local calendar boundaries and explicit preferences', () => {
  const date = (month, day) => new Date(2026, month - 1, day, 12);
  for (const [month, day, expected] of [[12,14,false],[12,15,true],[12,31,true],[1,1,true],[1,15,true],[1,16,false],[7,1,false]])
    assert.equal(isWinterSeason(date(month, day)), expected);
  assert.equal(winterEnabled('on', date(7, 1)), true);
  assert.equal(winterEnabled('off', date(12, 31)), false);
  assert.equal(winterEnabled('auto', date(12, 31)), true);
});

test('all shipped interfaces include the same seasonal assets', () => {
  for (const folder of ['ui', 'iphone-pwa', 'rust-android/assets/www']) {
    const html = fs.readFileSync(folder + '/index.html', 'utf8');
    assert.match(html, /href="winter\.css"/);
    assert.match(html, /src="winter\.js"/);
    for (const file of ['winter.css', 'winter.js', 'winter-stage.svg'])
      assert.equal(fs.readFileSync(folder + '/' + file, 'utf8'), fs.readFileSync('ui/' + file, 'utf8'));
  }
  const sw = fs.readFileSync('iphone-pwa/sw.js', 'utf8');
  for (const file of ['winter.css', 'winter.js', 'winter-stage.svg']) assert.ok(sw.includes('./' + file));
  assert.match(fs.readFileSync('ui/winter.css', 'utf8'), /prefers-reduced-motion/);
});
