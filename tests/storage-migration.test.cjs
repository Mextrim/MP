const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

for (const path of ['ui/app.js', 'rust-android/assets/www/app.js']) {
  test('migrates saved settings in ' + path, () => {
    const source = fs.readFileSync(path, 'utf8');
    const wrapper = source.slice(source.indexOf('const safeStorage ='), source.indexOf('function readStoredArray') > 0
      ? source.indexOf('function readStoredArray') : source.indexOf('let hlsLoaderPromise'));
    const data = new Map([['vk' + 'player_shuffle', '1']]);
    const localStorage = {
      getItem: key => data.has(key) ? data.get(key) : null,
      setItem: (key, value) => data.set(key, value),
      removeItem: key => data.delete(key),
    };
    const context = vm.createContext({ window: { localStorage } });
    vm.runInContext(wrapper, context);
    assert.equal(vm.runInContext("safeStorage.get('mp_shuffle')", context), '1');
    assert.equal(data.get('mp_shuffle'), '1');
    assert.equal(data.has('vk' + 'player_shuffle'), false);
    vm.runInContext("safeStorage.remove('mp_shuffle')", context);
    assert.equal(data.has('mp_shuffle'), false);
  });
}
