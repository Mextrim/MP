const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const js = fs.readFileSync('ui/app.js', 'utf8');

test('VK HLS quality selects the original level index by bitrate', () => {
  const start = js.indexOf('function musicQualityLevel(');
  const end = js.indexOf('function applyVkMusicQuality(', start);
  const select = vm.runInNewContext('(' + js.slice(start, end).trim() + ')');
  const levels = [{ bitrate: 320000 }, { bitrate: 96000 }, { bitrate: 192000 }];
  assert.equal(select(levels, 'auto'), -1);
  assert.equal(select(levels, 'low'), 1);
  assert.equal(select(levels, 'medium'), 2);
  assert.equal(select(levels, 'high'), 0);
  assert.equal(select([levels[0]], 'high'), -1);
});

test('local file browsing and offline track cache are absent while Yandex remains available', () => {
  const html = fs.readFileSync('ui/index.html', 'utf8');
  assert.ok(html.includes('id="tab-yandex"'));
  assert.ok(html.includes('data-mobile-tab="yandex"'));
  for (const selector of ['id="tab-local"', 'id="view-local"', 'data-mobile-tab="local"', 'id="fileInput"']) {
    assert.ok(!html.includes(selector), selector);
  }
  assert.ok(!html.includes('id="offlineCacheCard"'));
  assert.ok(!js.includes('function scanLocalMusic('));
});
