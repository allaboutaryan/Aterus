'use strict';
// The phone's half of the sealed channel. Fixtures only: no network, no relay, no phone.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');

const ROOT = path.join(__dirname, '..', '..');
const vectors = JSON.parse(fs.readFileSync(path.join(__dirname, 'seal-vectors.json'), 'utf8'));
const text = bytes => Buffer.from(bytes).toString('utf8');
const b64 = bytes => Buffer.from(bytes).toString('base64url');

// The browser's globals, as the module expects them.
globalThis.btoa = data => Buffer.from(data, 'binary').toString('base64');
globalThis.atob = data => Buffer.from(data, 'base64').toString('binary');

(async () => {
  const seal = await import(pathToFileURL(path.join(ROOT, 'host/public/js/seal.js')).href);
  const {subtle} = require('node:crypto').webcrypto;

  const load = async who => subtle.importKey('jwk',
    {kty: 'EC', crv: 'P-256', d: vectors[who].d, x: vectors[who].x, y: vectors[who].y},
    {name: 'ECDH', namedCurve: 'P-256'}, true, ['deriveBits']);

  // ---- base64url, the one encoding every key and frame crosses in.
  assert.equal(seal.toBase64url(new Uint8Array([251, 255, 190])), '-_--', 'the url alphabet, not the mail one');
  assert.equal(b64(seal.fromBase64url('-_--')), '-_--', 'and back again');
  for (const size of [0, 1, 2, 3, 32, 65]) {
    const bytes = Buffer.from(Array.from({length: size}, (_, index) => (index * 37) % 256));
    assert.deepEqual(Buffer.from(seal.fromBase64url(seal.toBase64url(bytes))), bytes, 'round trip at ' + size + ' bytes');
    assert.doesNotMatch(seal.toBase64url(bytes), /[+/=]/, 'no padding and no characters a URL would eat');
  }

  // ---- The agreed keys are the ones in the vectors. This is the check that keeps the two
  // halves of the channel in step: the computer's test reads the same file.
  const hostKeys = await seal.derive(await load('host'), vectors.phone.public, 'host', vectors.host.public);
  const phoneKeys = await seal.derive(await load('phone'), vectors.host.public, 'phone', vectors.phone.public);

  // The keys are non-extractable, so they are compared by what they do rather than by their
  // bytes: each one opens exactly the frame the vectors say it should.
  await assert.rejects(() => subtle.exportKey('raw', hostKeys.send), 'a derived key cannot be read back out');

  for (const frame of vectors.frames) {
    const bytes = seal.fromBase64url(frame.frame);
    const opener = frame.from === 'host' ? phoneKeys.receive : hostKeys.receive;
    const plain = await seal.open(opener, bytes);
    assert.equal(text(plain), text(seal.fromBase64url(frame.plaintext)), 'the ' + frame.from + ' frame opens to its plaintext');

    // The other direction's key must not open it. Two keys instead of one is what stops a frame
    // being replayed back at the party that sent it.
    const wrong = frame.from === 'host' ? hostKeys.receive : phoneKeys.receive;
    await assert.rejects(() => seal.open(wrong, bytes), 'the sender cannot open its own frame');
  }

  // ---- Round trip, both ways, with the module sealing as it will in the browser.
  const message = new TextEncoder().encode('Which project should agents work in?');
  const sealed = await seal.seal(hostKeys.send, message);
  assert.equal(sealed[0], 1, 'the frame says which version it is');
  assert.equal(text(await seal.open(phoneKeys.receive, sealed)), text(message), 'the phone reads what the computer sealed');
  const back = await seal.seal(phoneKeys.send, message);
  assert.equal(text(await seal.open(hostKeys.receive, back)), text(message), 'and the computer reads the reply');

  // Nothing of the plaintext survives into the frame, and the frame is not the plaintext's length
  // plus nothing: there is a nonce and a tag in there.
  assert.ok(!Buffer.from(sealed).includes(Buffer.from('project')), 'the plaintext is not in the frame');
  assert.equal(sealed.length, 1 + 12 + message.length + 16, 'version, nonce, ciphertext and tag');

  // ---- A fresh nonce every time: sealing the same bytes twice must not produce the same frame.
  const seen = new Set();
  for (let index = 0; index < 32; index++) seen.add(b64(await seal.seal(hostKeys.send, message)));
  assert.equal(seen.size, 32, 'every frame is different, so the nonce is not being reused');

  // ---- Tampering is refused, wherever it lands.
  for (const [where, at] of [['the version', 0], ['the nonce', 3], ['the ciphertext', 20], ['the tag', sealed.length - 1]]) {
    const broken = Uint8Array.from(sealed);
    broken[at] ^= 1;
    await assert.rejects(() => seal.open(phoneKeys.receive, broken), 'a bit flipped in ' + where + ' is refused');
  }
  for (const short of [new Uint8Array(0), new Uint8Array(13), Uint8Array.from([1, ...new Uint8Array(12)])]) {
    await assert.rejects(() => seal.open(phoneKeys.receive, short), 'a frame too short to hold anything is refused');
  }

  // ---- A stranger's key agrees nothing. Pairing is what makes the channel, and a key that was
  // never paired cannot read it.
  const stranger = await seal.generate();
  const strangerKeys = await seal.derive(stranger.privateKey, vectors.host.public, 'phone', stranger.public);
  await assert.rejects(() => seal.open(strangerKeys.receive, sealed), 'an unpaired key opens nothing');

  // ---- A new pairing is a new channel: re-pairing rotates the keys without being asked.
  const again = await seal.generate();
  assert.notEqual(again.public, stranger.public, 'each pairing generates its own key');
  const rotated = await seal.derive(again.privateKey, vectors.host.public, 'phone', again.public);
  await assert.rejects(() => seal.open(rotated.receive, sealed), 'frames from the old pairing stay shut');

  // ---- A public key that is not a point on the curve is refused rather than used.
  for (const bad of ['', 'AAAA', b64(Buffer.alloc(65)), b64(Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 9)]))]) {
    await assert.rejects(() => seal.importPublic(bad), 'a key that is not a P-256 point is refused: ' + bad.slice(0, 8));
  }

  console.log('PASS: sealed channel agrees the vectors’ keys, seals both directions, refuses tampering, strangers and the old pairing (fixtures only)');
})().catch(error => { console.error(error); process.exitCode = 1; });
