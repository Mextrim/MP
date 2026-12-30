const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

function renderPlatform(html, platform) {
  let result = '';
  let rest = html;
  while (rest.includes('<!-- platform:')) {
    const start = rest.indexOf('<!-- platform:');
    result += rest.slice(0, start);
    const end = rest.indexOf(' -->', start);
    assert.ok(end >= 0);
    const name = rest.slice(start + 14, end);
    assert.ok(['windows', 'android'].includes(name));
    const close = `<!-- /platform:${name} -->`;
    const closeAt = rest.indexOf(close, end);
    assert.ok(closeAt >= 0);
    const content = rest.slice(end + 4, closeAt);
    assert.ok(!content.includes('<!-- platform:'));
    if (name === platform) result += content;
    rest = rest.slice(closeAt + close.length);
  }
  assert.ok(!rest.includes('<!-- /platform:'));
  return result + rest;
}

test('platform-specific controls and update instructions stay separate', () => {
  const source = fs.readFileSync('ui/index.html', 'utf8');
  const windows = renderPlatform(source, 'windows');
  const android = renderPlatform(source, 'android');
  for (const id of ['view-obs', 'discordStatusBadge', 'keyboardShortcutsCard', 'audioOutputSettingRow', 'downloadFolderBar']) {
    assert.ok(windows.includes(`id="${id}"`), `Windows missing ${id}`);
    assert.ok(!android.includes(`id="${id}"`), `Android contains ${id}`);
  }
  for (const id of ['androidPerksCard', 'legacyAndroidUpdateModal']) {
    assert.ok(android.includes(`id="${id}"`), `Android missing ${id}`);
    assert.ok(!windows.includes(`id="${id}"`), `Windows contains ${id}`);
  }
  for (const id of ['offlineCacheCard', 'btnCacheAllVk', 'btnNpCache', 'addTrackModal']) {
    assert.ok(!android.includes(`id="${id}"`), `Android contains ${id}`);
    assert.ok(!windows.includes(`id="${id}"`), `Windows contains ${id}`);
  }
  assert.match(windows, /Плеер перезапустится автоматически/);
  assert.doesNotMatch(windows, /Android запросит подтверждение/);
  assert.match(android, /Android запросит подтверждение/);
  assert.doesNotMatch(android, /Плеер перезапустится автоматически/);
});
