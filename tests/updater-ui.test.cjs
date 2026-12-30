const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function harness() {
  const source = fs.readFileSync('ui/app.js', 'utf8');
  const start = source.indexOf('function stopAutoUpdate()');
  const end = source.indexOf('window.onAndroidUpdateStatus', start);
  assert.ok(start >= 0 && end > start);
  let tick;
  const state = {
    latestUpdateInfo: { latest_version: '2.0.3' }, appSettings: { autoUpdates: true },
    autoUpdateAttempted: '', autoUpdateTimer: null, desktopUpdateReady: false, desktopPreparation: null,
    isPlaying: false, audio: { paused: true }, document: { hidden: false, getElementById: () => null },
    safeStorage: { get: () => null }, installs: 0,
    setInterval: fn => { tick = fn; return 1; }, clearInterval: () => {},
    installAppUpdate: () => { state.installs++; }
  };
  vm.createContext(state);
  vm.runInContext(source.slice(start, end), state);
  return { state, tick: () => tick() };
}

test('automatic installation waits for playback to stop', () => {
  const { state, tick } = harness();
  state.isPlaying = true;
  state.scheduleAutoUpdate();
  for (let i = 0; i < 40; i++) tick();
  assert.equal(state.installs, 0);
  state.isPlaying = false;
  for (let i = 0; i < 30; i++) tick();
  assert.equal(state.installs, 1);
});

test('automatic installation respects disabled settings', () => {
  const { state } = harness();
  state.appSettings.autoUpdates = false;
  state.scheduleAutoUpdate();
  assert.equal(state.autoUpdateTimer, null);
});
