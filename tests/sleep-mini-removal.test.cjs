const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('interfaces omit sleep timer and compact window controls', () => {
  for (const file of ['ui/index.html', 'rust-android/assets/www/index.html', 'iphone-pwa/index.html']) {
    const html = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(html, /sleepModal|sleepSelect|btnSleepTimer|toggleMiniPlayer|Таймер сна|Мини-плеер/i, file);
  }
});

test('playback and native window code omit removed features', () => {
  for (const file of ['ui/app.js', 'rust-android/assets/www/app.js', 'iphone-pwa/app.js', 'src/main.rs', 'electron/main.js', 'rust-android/ui-wasm/src/main.rs']) {
    const code = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(code, /setSleepTimer|checkSleepTimer|sleepDeadline|sleepBadge|toggleMiniPlayer|toggle_mini_player|ToggleMini|sleep_active/i, file);
  }
});
