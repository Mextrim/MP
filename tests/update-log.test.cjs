const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { parseNotes } = require('../ui/update-log.js');

test('release notes retain sections and omit Android updater metadata', () => {
  const sections = parseNotes('# Изменения в v2.0.18\n## Исправления\n- Ошибка\nAndroid-Package: test\nAndroid-Version: 2.0.18');
  assert.deepEqual(sections, [{ title: 'Исправления', items: ['Ошибка'] }]);
});

test('bundled web and Android logs match the shared source', () => {
  for (const file of ['changelog.json', 'update-log.js']) {
    const source = fs.readFileSync('ui/' + file, 'utf8');
    for (const dir of ['iphone-pwa', 'rust-android/assets/www'])
      assert.equal(fs.readFileSync(dir + '/' + file, 'utf8'), source);
  }
});

test('release notes are generated for the current version', () => {
  const version = fs.readFileSync('Cargo.toml', 'utf8').match(/^version = "([^"]+)"/m)[1];
  const notes = execFileSync(process.execPath, ['scripts/release-notes.cjs', version], { encoding: 'utf8' });
  assert.ok(notes.includes(version));
  assert.match(notes, /^## /m);
});
