const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const palettes = require('../ui/theme-palettes.json');

class Element {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.dataset = {};
    this.attrs = {};
    this.styles = {};
    this.style = { setProperty: (key, value) => { this.styles[key] = value; } };
    this.classList = { toggle: (key, enabled) => { this.attrs[key] = enabled; } };
  }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  setAttribute(key, value) { this.attrs[key] = value; }
}

test('theme cards render distinct accessible artwork and the selected state', () => {
  const grid = new Element('div');
  const web = new Element('div');
  const document = {
    documentElement: { dataset: { theme: 'sunset' } },
    getElementById: () => grid,
    querySelector: () => web,
    createElement: tag => new Element(tag),
    createElementNS: (_, tag) => new Element(tag)
  };
  const selected = [];
  const window = { MPThemePalettes: palettes, setAppTheme: id => selected.push(id) };
  vm.runInNewContext(fs.readFileSync('ui/theme-picker.js', 'utf8'), { document, window });
  assert.equal(grid.children.length, palettes.length);
  assert.equal(web.children.length, palettes.length);
  const symbols = new Set();
  grid.children.forEach((card, i) => {
    const art = card.children[0];
    assert.equal(art.attrs['aria-hidden'], 'true');
    assert.equal(art.styles['--preview-accent'], palettes[i].accent);
    symbols.add(art.children[0].children[0].children.map(path => path.attrs.d).join('|'));
    assert.equal(card.attrs['aria-pressed'], String(palettes[i].id === 'sunset'));
    assert.equal(web.children[i].attrs['aria-pressed'], String(palettes[i].id === 'sunset'));
    card.onclick();
  });
  assert.equal(symbols.size, palettes.length);
  assert.deepEqual(selected, palettes.map(p => p.id));
});

test('shipped theme artwork stays synchronized', () => {
  const picker = fs.readFileSync('ui/theme-picker.js', 'utf8');
  for (const file of ['iphone-pwa/theme-picker.js', 'rust-android/assets/www/theme-picker.js'])
    assert.equal(fs.readFileSync(file, 'utf8'), picker);
  const css = fs.readFileSync('ui/themes.css', 'utf8');
  assert.equal(fs.readFileSync('rust-android/assets/www/themes.css', 'utf8'), css);
  for (const file of ['ui/themes.css', 'iphone-pwa/themes.css'])
    assert.match(fs.readFileSync(file, 'utf8'), /\.theme-emblem\s*\{/);
});
