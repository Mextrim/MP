const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('desktop and Android group update controls and retain their actions', () => {
  for (const folder of ['ui', 'rust-android/assets/www']) {
    const html = fs.readFileSync(folder + '/index.html', 'utf8');
    const card = html.slice(html.indexOf('id="updateSettingsCard"'));
    assert.match(card, /class="update-actions"/);
    assert.match(card, /id="btnCheckUpdates"[^>]*checkForAppUpdates\(true\)/);
    assert.match(card, /id="btnInstallUpdate"[^>]*installAppUpdate\(\)/);
    assert.match(card, /open_url[^\n]*github\.com\/Mextrim\/MP\/releases/);
    assert.match(html, /href="update-actions\.css(?:\?[^"]*)?"/);
    assert.equal(fs.readFileSync(folder + '/update-actions.css', 'utf8'), fs.readFileSync('ui/update-actions.css', 'utf8'));
  }
  const log = fs.readFileSync('ui/update-log.js', 'utf8');
  assert.match(log, /actions \|\| target/);
  assert.match(log, /fa-clock-rotate-left/);
  assert.match(log, /b\.onclick = \(\) => show/);
});
