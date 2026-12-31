const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const palettes = require('../ui/theme-palettes.json');

function whiteContrast(hex) {
  const c = hex.slice(1).match(/../g).map(v => parseInt(v,16)/255)
    .map(v => v <= .04045 ? v/12.92 : ((v+.055)/1.055)**2.4);
  return 1.05 / (.2126*c[0] + .7152*c[1] + .0722*c[2] + .05);
}

test('all generated action gradients support white labels', () => {
  for (const [file, token] of [['ui/themes.css','--accent-gradient'], ['iphone-pwa/themes.css','--button-gradient'], ['rust-android/ui-wasm/themes.css','--mp-gradient']]) {
    const css = fs.readFileSync(file, 'utf8');
    const gradients = [...css.matchAll(new RegExp(token + ':linear-gradient\\(125deg,(#[0-9a-f]{6}),(#[0-9a-f]{6})\\)', 'g'))];
    assert.equal(gradients.length, palettes.length, file);
    for (const [,a,b] of gradients) for (const color of [a,b])
      assert.ok(whiteContrast(color) >= 4.5, file + ' ' + color);
  }
});

test('Material You adapts to light and dark themes and restores palette values', () => {
  for (const file of ['ui/app.js','rust-android/assets/www/app.js']) {
    const source = fs.readFileSync(file,'utf8');
    const start = source.indexOf('function applyMaterialYouAccent(enabled)');
    const end = source.indexOf('function hapticTick()',start);
    const values = {};
    const root = { dataset:{ theme:'light' }, style:{ setProperty:(k,v) => { values[k]=v; }, removeProperty:k => { delete values[k]; } } };
    const context = { document:{ documentElement:root }, window:{ MPThemePalettes:palettes, MexAndroid:{ getDynamicAccentColor:() => '#ffffff' } } };
    vm.runInNewContext(source.slice(start,end),context);
    context.applyMaterialYouAccent(true);
    assert.ok(whiteContrast(values['--accent']) >= 4.5);
    assert.match(values['--accent-gradient'], /42%, #000/);
    root.dataset.theme = 'minimal';
    context.applyMaterialYouAccent(true);
    assert.ok(whiteContrast(values['--accent']) >= 4.5);
    root.dataset.theme = 'midnight';
    context.applyMaterialYouAccent(true);
    assert.equal(values['--accent'],'#ffffff');
    context.applyMaterialYouAccent(false);
    assert.deepEqual(values,{});
  }
});
