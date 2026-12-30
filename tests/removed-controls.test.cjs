const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('listening statistics and track-copy controls are removed', () => {
  const html = fs.readFileSync('ui/index.html', 'utf8');
  const js = fs.readFileSync('ui/app.js', 'utf8');
  assert.doesNotMatch(html, /statsSettingsCard|listeningStatsContainer|btnCopyTrack/);
  assert.doesNotMatch(js, /listeningStats|ListeningStats|recordTrackPlay|copyCurrentTrackTitle/);
});
