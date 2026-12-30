const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('home opens with the music sections without the promotional banner', () => {
  const html = fs.readFileSync('ui/index.html', 'utf8');
  const home = html.split('id="view-home"')[1].split('</section>')[0];
  assert.doesNotMatch(home, /hero-banner|studio-disc\.svg|Твоя музыка/);
  assert.match(home, /id="genreGrid"/);
  assert.doesNotMatch(html, /Топ чарт VK Музыки|id="view-charts"|id="tab-charts"/);
});
