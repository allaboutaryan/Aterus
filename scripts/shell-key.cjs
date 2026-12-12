'use strict';
// Makes a release signing key pair for the app shell. Run once, keep the private half somewhere
// only you can reach, and never commit it:
//
//   node scripts/shell-key.cjs > ~/.aterus-shell-key.json   # private, keep it safe
//
// It prints the private key as JSON on stdout and the public key on stderr, so a redirect like
// the one above puts the secret in a file and leaves the public half on your screen to paste
// into host/public/sw.js. Nothing is written to the repository by this script.
const {generateKeyPairSync} = require('node:crypto');

const {privateKey} = generateKeyPairSync('ec', {namedCurve: 'P-256'});
const jwk = privateKey.export({format: 'jwk'});
const raw = Buffer.concat([
  Buffer.from([4]),
  Buffer.from(jwk.x, 'base64url'),
  Buffer.from(jwk.y, 'base64url'),
]);

process.stdout.write(JSON.stringify({kty: 'EC', crv: 'P-256', d: jwk.d, x: jwk.x, y: jwk.y}, null, 2) + '\n');
process.stderr.write(
  '\nPublic key, for SHELL_KEY in host/public/sw.js:\n\n  ' + raw.toString('base64url') + '\n\n' +
  'Keep the private key off this machine if you can, and out of the repository either way.\n' +
  'Losing it means a new key and a new trust-on-first-install for everyone; leaking it means\n' +
  'somebody else can sign a shell your users will accept.\n');
