const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('radio catalogs exclude the removed station', () => {
  for (const file of ['src/radio_stations.json', 'rust-android/radio_stations.json', 'iphone-pwa/radio-stations.json']) {
    const stations = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(stations.length, 60, file);
    assert.ok(stations.every(station => station.id !== 'tvoefm'), file);
  }
  for (const file of ['ui/app.js', 'rust-android/assets/www/app.js']) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /tvoefm/i, file);
  }
});

test('web radio hides the removed station even from an older cached catalog', () => {
  const vm = require('node:vm');
  const source = fs.readFileSync('iphone-pwa/app.js', 'utf8');
  const start = source.indexOf('function isExcludedWebStation(');
  const end = source.indexOf('\nboot();', start);
  const context = vm.createContext({});
  vm.runInContext(source.slice(start, end), context);
  assert.equal(context.isExcludedWebStation({ id: 'tvoefm' }), true);
  assert.equal(context.isExcludedWebStation({ title: 'Твоё ФМ' }), true);
  assert.equal(context.isExcludedWebStation({ title: 'Хит FM' }), false);
});
