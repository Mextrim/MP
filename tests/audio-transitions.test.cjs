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
  vm.runInContext(source.slice(source.indexOf('function getPlaybackQueueIndex()'), source.indexOf('function maybeCrossfadeNext()')), ctx);
  ctx.nextTrack();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(played, ['2']);
});

test('panel navigation follows the playing Yandex track after the queue changes', () => {
  const first = { id: 'ym-1', source: 'yandex' };
  const second = { id: 'ym-2', source: 'yandex' };
  const third = { id: 'ym-3', source: 'yandex' };
  const list = [second, third];
  const played = [];
  const ctx = vm.createContext({
    currentPlaylist: list, currentTrack: second, currentIndex: 1,
    pendingYandexNext: null, isShuffle: false, audio: { currentTime: 0 },
    hapticTick() {}, isTrackPlayable: () => true,
    playTrack: t => { played.push(t.id); ctx.currentTrack = t; }
  });
  vm.runInContext(source.slice(source.indexOf('function getPlaybackQueueIndex()'), source.indexOf('let isSeekingDrag')), ctx);
  ctx.nextTrack();
  ctx.prevTrack();
  assert.deepEqual(played, ['ym-3', 'ym-2']);
  list.unshift(first);
  ctx.nextTrack();
  assert.deepEqual(played, ['ym-3', 'ym-2', 'ym-3']);
});

test('previous restarts the current track after three seconds', () => {
  const ctx = vm.createContext({
    currentPlaylist: [{ id: '1' }], pendingYandexNext: null,
    audio: { currentTime: 12, ended: false }, hapticTick() {},
    playTrack() { throw new Error('unexpected switch'); }
  });
  vm.runInContext(source.slice(source.indexOf('function prevTrack()'), source.indexOf('let isSeekingDrag')), ctx);
  ctx.prevTrack();
  assert.equal(ctx.audio.currentTime, 0);
});
