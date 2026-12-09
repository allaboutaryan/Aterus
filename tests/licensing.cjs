'use strict';
// Licensing: Aterus is "MIT OR Apache-2.0", every download and the desktop app carry
// the license files, and the host never serves them.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const LICENSE_FILES = ['LICENSE', 'LICENSE-MIT', 'LICENSE-APACHE', 'THIRD_PARTY_NOTICES.md'];

for (const name of LICENSE_FILES) assert.ok(fs.statSync(path.join(root, name)).isFile(), name + ' exists at the repo root');

assert.match(read('LICENSE-MIT'), /^MIT License\n\nCopyright \(c\) 2026 Aryan Kumar\n/);
assert.match(read('LICENSE-MIT'), /THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND/);
// The standard Apache-2.0 text from apache.org, byte for byte.
assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(root, 'LICENSE-APACHE'))).digest('hex'),
  'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30');
const license = read('LICENSE');
for (const text of ['MIT OR Apache-2.0', 'at your option', 'LICENSE-MIT', 'LICENSE-APACHE', 'THIRD_PARTY_NOTICES.md']) {
  assert.ok(license.includes(text), 'LICENSE mentions ' + text);
}
assert.equal(JSON.parse(read('package.json')).license, 'MIT OR Apache-2.0');
assert.match(read('README.md'), /\n## License\n[\s\S]*MIT OR Apache-2\.0/);

// Every relative link in the notices points to a file that exists.
const notices = read('THIRD_PARTY_NOTICES.md');
const links = [...notices.matchAll(/\]\(([^)#]+)\)/g)].map(m => m[1]).filter(link => !/^https?:/.test(link));
assert.ok(links.length >= 5, 'notices link to the vendored license files');
for (const link of links) assert.ok(fs.existsSync(path.join(root, link)), 'notice link exists: ' + link);
for (const name of ['xterm.js', 'qrcodegen', 'Python', 'PyInstaller', 'cloudflared']) assert.ok(notices.includes(name), 'notice for ' + name);

// Downloads (release.py) and the desktop app (desktop.spec) carry the license files.
const release = read('host/release.py');
const spec = read('host/desktop.spec');
for (const name of LICENSE_FILES) {
  assert.ok(release.includes("'" + name + "'"), 'release.py packages ' + name);
  assert.ok(spec.includes("'" + name + "'"), 'desktop.spec bundles ' + name);
}

// The host does not serve them: not in the shell allowlists and not under host/public.
const served = read('host/http_server.py').match(/SHELL_FILES = \(([\s\S]*?)\n\)/)[1] + read('host/public/sw.js');
for (const name of LICENSE_FILES) {
  assert.ok(!served.includes("'" + name + "'") && !served.includes("'/" + name + "'"), name + ' is not served');
  assert.ok(!fs.existsSync(path.join(root, 'host/public', name)), name + ' is not under host/public');
}
console.log('licensing: ok');
