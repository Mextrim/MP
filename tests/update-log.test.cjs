const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { parseNotes } = require('../ui/update-log.js');

test('release notes retain sections and omit Android updater metadata', () => {
  const sections = parseNotes('# Изменения в v2.0.18\n## Исправления\n- Ошибка\nAndroid-Package: test\nAndroid-Version: 2.0.18');
  assert.deepEqual(sections, [{ title: 'Исправления', items: ['Ошибка'] }]);
});

test('bundled logs match their platform source', () => {
  for (const file of ['changelog.json', 'update-log.js']) {
    const source = fs.readFileSync('ui/' + file, 'utf8');
    assert.equal(fs.readFileSync('rust-android/assets/www/' + file, 'utf8'), source);
    const web = fs.readFileSync('iphone-pwa/' + file, 'utf8');
    if (file === 'changelog.json') {
      const { webChangelog } = require('../scripts/web-changelog.cjs');
      assert.deepEqual(JSON.parse(web), webChangelog(JSON.parse(source)));
    } else assert.equal(web, source);
  }
});

test('release notes are generated for the current version', () => {
  const version = fs.readFileSync('Cargo.toml', 'utf8').match(/^version = "([^"]+)"/m)[1];
  const notes = execFileSync(process.execPath, ['scripts/release-notes.cjs', version], { encoding: 'utf8' });
  assert.ok(notes.includes(version));
  assert.match(notes, /^## /m);
});
