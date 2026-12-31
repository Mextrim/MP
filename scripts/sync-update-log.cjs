const fs = require('node:fs');
for (const file of ['changelog.json', 'update-log.js']) {
  for (const dir of ['iphone-pwa', 'rust-android/assets/www']) {
    fs.copyFileSync('ui/' + file, dir + '/' + file);
  }
}
