const fs = require('node:fs');
const path = require('node:path');
const entries = JSON.parse(fs.readFileSync(path.join(__dirname, '../ui/changelog.json'), 'utf8'));
const version = process.argv[2] === '--latest' ? entries[0]?.version : process.argv[2];
const entry = entries.find(item => item.version === version);
if (!entry || !Array.isArray(entry.sections) || !entry.sections.length) {
  console.error('Нет журнала изменений для версии ' + version);
  process.exit(1);
}
console.log('# Изменения в v' + entry.version);
for (const section of entry.sections) {
  console.log('\n## ' + section.title);
  for (const item of section.items) console.log('- ' + item);
}
