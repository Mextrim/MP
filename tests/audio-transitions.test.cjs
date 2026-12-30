const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('ui/app.js', 'utf8');

test('crossfade preserves the outgoing element until the incoming stream starts', () => {
  let tick;
  let now = 0;
  const outgoing = {
    volume: 0.8, paused: false, ended: false, getAttribute: () => 'old.mp3',
    removeAttribute() {}, pause() { this.paused = true; }, load() {}, remove() {},
    parentNode: { insertBefore() {} }
  };
  const incoming = { volume: 1, addEventListener() {} };
  const ctx = vm.createContext({
    audio: outgoing, audioListeners: [], audioHandoff: null, audioSourceNode: null,
    appSettings: { fadeTransitions: true }, isMuted: false, volume: 0.8, window: {},
    document: { createElement: () => incoming },
    Date: { now: () => now },
    setTimeout: () => 1, clearTimeout() {},
    setInterval: fn => { tick = fn; return 2; }, clearInterval() {}
  });
  vm.runInContext(source.slice(source.indexOf('function onAudio('), source.indexOf('const btnPlayPause')), ctx);
  assert.equal(ctx.prepareAudioHandoff('new.mp3'), true);
  assert.equal(ctx.audio, incoming);
  assert.equal(incoming.volume, 0);
  assert.equal(outgoing.paused, false);
  ctx.startAudioHandoff();
  now = 600;
  tick();
  assert.ok(incoming.volume > 0 && incoming.volume < 0.8);
  assert.ok(outgoing.volume > 0 && outgoing.volume < 0.8);
  now = 1200;
  tick();
  assert.equal(outgoing.paused, true);
  assert.equal(incoming.volume, 0.8);
  assert.equal(ctx.audioHandoff, null);
});

test('next track waits for the next Yandex page instead of wrapping', async () => {
  const list = [{ id: '1' }];
  const played = [];
  const ctx = vm.createContext({
    currentPlaylist: list, yandexLibrary: list, yandexLibraryOffset: 40,
    currentTrack: list[0], currentIndex: 0, pendingYandexNext: null, isShuffle: false,
    loadMoreYandexLibrary: async () => { list.push({ id: '2' }); ctx.yandexLibraryOffset = -1; },
    hapticTick() {}, isTrackPlayable: () => true,
    playTrack: t => played.push(t.id),
    updatePlayerUI() {}, syncTrackState() {}, showToast() {}
  });
  vm.runInContext(source.slice(source.indexOf('function nextTrack()'), source.indexOf('function prevTrack()')), ctx);
  ctx.nextTrack();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(played, ['2']);
});
