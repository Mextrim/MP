const fs = require('node:fs');
const { webChangelog } = require('./web-changelog.cjs');
for (const file of ['changelog.json', 'update-log.js', 'update-log.css'])
  fs.copyFileSync('ui/' + file, 'rust-android/assets/www/' + file);
for (const file of ['update-log.js', 'update-log.css']) fs.copyFileSync('ui/' + file, 'iphone-pwa/' + file);
const notes = webChangelog(JSON.parse(fs.readFileSync('ui/changelog.json', 'utf8')));
fs.writeFileSync('iphone-pwa/changelog.json', JSON.stringify(notes, null, 2) + '\n');
