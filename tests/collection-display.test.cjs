const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const app = fs.readFileSync('ui/app.js', 'utf8');

test('only the selected occurrence is highlighted in a collection', () => {
  const start = app.indexOf('function isTrackMatchingCurrent(');
  const end = app.indexOf('function updateActiveRows()', start);
  const ctx = vm.createContext({});
  vm.runInContext(app.slice(start, end), ctx);
  vm.runInContext([
    'var list = [',
    "  {id:'ym-1',source:'yandex',title:'Song',artist:'Artist',duration:196},",
    "  {id:'ym-1',source:'yandex',title:'Song',artist:'Artist',duration:220},",
    "  {id:'ym-1',source:'yandex',title:'Song',artist:'Artist',duration:220}",
    ']; var currentPlaylist = list, currentIndex = 2, currentTrack = list[2];'
  ].join('\n'), ctx);
  assert.equal(vm.runInContext('isTrackRowCurrent(list[0], list, 0)', ctx), false);
  assert.equal(vm.runInContext('isTrackRowCurrent(list[1], list, 1)', ctx), false);
  assert.equal(vm.runInContext('isTrackRowCurrent(list[2], list, 2)', ctx), true);
  assert.equal(vm.runInContext('isTrackMatchingCurrent(list[0])', ctx), false);
});

test('VK and Yandex share collection kinds and distinguish owners', () => {
  const start = app.indexOf('function collectionKind(');
  const end = app.indexOf('function setCollectionShelfFilter(', start);
  const ctx = vm.createContext({});
  vm.runInContext(app.slice(start, end), ctx);
  assert.equal(vm.runInContext('collectionKind({is_album:true})', ctx), 'album');
  assert.equal(vm.runInContext('collectionKind({type:"playlist"})', ctx), 'playlist');
  assert.notEqual(vm.runInContext('collectionKey({id:1,owner_id:2})', ctx),
    vm.runInContext('collectionKey({id:1,owner_id:3})', ctx));
});
