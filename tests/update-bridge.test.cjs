const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('Android checks return through the native bridge', async () => {
  const source = fs.readFileSync('ui/app.js', 'utf8');
  const flow = source.slice(source.indexOf('let androidCheckRequest ='), source.indexOf('function stopAutoUpdate()'));
  const window = { MexAndroid: { checkGithubUpdates(id) {
    queueMicrotask(() => window.onAndroidGithubCheck(id, '{"ok":true,"has_update":true}'));
  } } };
  const context = vm.createContext({ window, setTimeout, clearTimeout, fetch() { throw Error('unexpected fetch'); } });
  vm.runInContext(flow, context);
  const result = await vm.runInContext('requestUpdateCheck()', context);
  assert.equal(result.has_update, true);
});

test('PWA caches the update controller and checks the service worker', () => {
  const worker = fs.readFileSync('iphone-pwa/sw.js', 'utf8');
  const controller = fs.readFileSync('iphone-pwa/update.js', 'utf8');
  assert.match(worker, /update\.js\?v=/);
  assert.match(controller, /registration\.update\(\)/);
  assert.match(controller, /audio && !audio\.paused/);
});
