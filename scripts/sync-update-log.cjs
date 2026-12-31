const fs = require('node:fs');
const { webChangelog } = require('./web-changelog.cjs');
for (const file of ['changelog.json', 'update-log.js'])
  fs.copyFileSync('ui/' + file, 'rust-android/assets/www/' + file);
fs.copyFileSync('ui/update-log.js', 'iphone-pwa/update-log.js');
const notes = webChangelog(JSON.parse(fs.readFileSync('ui/changelog.json', 'utf8')));
fs.writeFileSync('iphone-pwa/changelog.json', JSON.stringify(notes, null, 2) + '\n');
