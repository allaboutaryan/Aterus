// Updates SHELL in host/public/sw.js after any change to the app shell. The digest covers every
// file the service worker caches (the same rule as host/tests/test_sw_contract.cjs), so a new
// shell always reaches installed apps through a new worker and a fresh cache.
// Usage: node scripts/shell-digest.cjs
'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const PUBLIC = path.join(__dirname, '../host/public');
const worker = path.join(PUBLIC, 'sw.js');
const source = fs.readFileSync(worker, 'utf8');
const list = source.match(/const PUBLIC = \[([\s\S]*?)\];/)[1];
const digest = crypto.createHash('sha256');
for (const [, entry] of list.matchAll(/'([^']+)'/g)) {
  const name = entry === '/' ? 'index.html' : entry.slice(1);
  digest.update(entry + '\0').update(fs.readFileSync(path.join(PUBLIC, name))).update('\0');
}
const value = digest.digest('hex').slice(0, 16);
fs.writeFileSync(worker, source.replace(/const SHELL = '[0-9a-f]{16}';/, "const SHELL = '" + value + "';"));
console.log('SHELL = ' + value);
