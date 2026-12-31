const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('Windows builds and publishes only MP.exe', () => {
  const cargo = fs.readFileSync('Cargo.toml', 'utf8');
  const workflow = fs.readFileSync('.github/workflows/windows.yml', 'utf8');
  assert.equal((cargo.match(/\[\[bin\]\]/g) || []).length, 1);
  assert.match(cargo, /name = "mp"\s+path = "src\/main.rs"/);
  assert.match(workflow, /cargo build --release --locked --bin mp/);
  assert.match(workflow, /gh release create \$env:GITHUB_REF_NAME MP\.exe --title/);
  assert.doesNotMatch(workflow, /mp-native/i);
});
