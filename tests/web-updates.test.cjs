const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function harness() {
  const handlers = {}, swHandlers = {}, sent = [];
  const elements = {};
  function element(id) {
    return elements[id] ||= {
      textContent: '', checked: false, disabled: false,
      classList: { add() {}, remove() {} },
      addEventListener(type, fn) { handlers[id + ':' + type] = fn; },
      querySelector(selector) { return element(selector.slice(1)); },
      before() {}
    };
  }
  const audio = { paused: true };
  const reg = {
    waiting: { postMessage: value => sent.push(value.type) },
    addEventListener(type, fn) { handlers[type] = fn; },
    async update() {}
  };
  const sw = {
    controller: {},
    addEventListener(type, fn) { swHandlers[type] = fn; },
    async register() { return reg; }
  };
  let reloads = 0, timeout;
  const context = {
    navigator: { serviceWorker: sw }, location: { protocol: 'https:', reload() { reloads++; } },
    document: {
      hidden: false, createElement: () => element('section'), querySelector: () => element('footer'),
      getElementById: () => audio, addEventListener() {}
    },
    localStorage: { getItem: () => null, setItem() {} },
    setTimeout(fn) { timeout = fn; return 1; }, clearTimeout() { timeout = null; }, setInterval() {}
  };
  vm.runInNewContext(fs.readFileSync('iphone-pwa/update.js', 'utf8'), context);
  return { sent, swHandlers, audio, handlers, elements, tick: () => timeout?.(), reloads: () => reloads };
}

test('web updates wait for playback and reload after activation', async () => {
  const h = harness();
  await new Promise(resolve => setImmediate(resolve));
  h.audio.paused = false;
  h.tick();
  assert.deepEqual(h.sent, []);
  h.audio.paused = true;
  h.tick();
  assert.deepEqual(h.sent, ['APPLY_UPDATE']);
  assert.equal(h.reloads(), 0);
  h.swHandlers.controllerchange();
  assert.equal(h.reloads(), 1);
});

test('web updates can be disabled', async () => {
  const h = harness();
  await new Promise(resolve => setImmediate(resolve));
  h.elements.webAutoUpdate.checked = false;
  h.handlers['webAutoUpdate:change']();
  h.tick();
  assert.deepEqual(h.sent, []);
});
