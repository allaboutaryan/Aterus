'use strict';
// Signs the app shell. Reads the private key made by scripts/shell-key.cjs and writes
// host/public/shell.json (every shell file and its SHA-256) and host/public/shell-signature.txt
// (an ECDSA P-256 signature over those exact bytes).
//
//   node scripts/sign-shell.cjs ~/.aterus-shell-key.json
//
// The service worker checks both before it will install a shell, and once it has seen a signed
// shell it refuses one that is not signed by the same key. A build that is never signed still
// works: it just never earns that protection.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'host', 'public');

function shellPaths() {
  const worker = fs.readFileSync(path.join(PUBLIC_DIR, 'sw.js'), 'utf8');
  const list = worker.match(/const PUBLIC = \[([\s\S]*?)\];/);
  if (!list) throw new Error('host/public/sw.js does not declare PUBLIC');
  return [...list[1].matchAll(/'([^']+)'/g)].map(match => match[1]);
}

function main() {
  const keyFile = process.argv[2];
  if (!keyFile) {
    console.error('usage: node scripts/sign-shell.cjs <private-key.json>\n' +
      'Make one with: node scripts/shell-key.cjs > ~/.aterus-shell-key.json');
    process.exitCode = 2;
    return;
  }
  const jwk = JSON.parse(fs.readFileSync(keyFile, 'utf8'));
  const key = crypto.createPrivateKey({key: jwk, format: 'jwk'});

  const files = {};
  for (const entry of shellPaths()) {
    const name = entry === '/' ? 'index.html' : entry.slice(1);
    const bytes = fs.readFileSync(path.join(PUBLIC_DIR, name));
    files[entry] = crypto.createHash('sha256').update(bytes).digest('base64url');
  }

  // Sorted keys and a fixed shape, so the bytes that get signed are the bytes anyone can
  // reproduce from the same shell. The signature covers this text exactly.
  const manifest = JSON.stringify({
    version: fs.readFileSync(path.join(ROOT, 'host', 'VERSION'), 'utf8').trim(),
    algorithm: 'ECDSA-P256-SHA256',
    files: Object.fromEntries(Object.keys(files).sort().map(name => [name, files[name]])),
  }, null, 2) + '\n';

  const signature = crypto.sign('sha256', Buffer.from(manifest, 'utf8'), {key, dsaEncoding: 'ieee-p1363'});
  fs.writeFileSync(path.join(PUBLIC_DIR, 'shell.json'), manifest);
  fs.writeFileSync(path.join(PUBLIC_DIR, 'shell-signature.txt'), signature.toString('base64url') + '\n');

  const publicJwk = crypto.createPublicKey(key).export({format: 'jwk'});
  const raw = Buffer.concat([Buffer.from([4]), Buffer.from(publicJwk.x, 'base64url'), Buffer.from(publicJwk.y, 'base64url')]);
  console.log('signed ' + Object.keys(files).length + ' shell files');
  console.log('public key: ' + raw.toString('base64url'));
  console.log('Set SHELL_KEY in host/public/sw.js to that value if it is not there already.');
}

main();
