// The phone's half of the sealed channel. The relay carries these frames and cannot read them:
// it never holds a key, and every frame that crosses it is ciphertext with a tag.
//
// P-256 ECDH agrees a secret during pairing — the step the owner already confirms by typing six
// digits on the computer — and HKDF-SHA256 turns it into two AES-256-GCM keys, one per
// direction. Two keys rather than one means a frame can never be replayed back at the party that
// sent it: the other direction's key simply will not open it.

const VERSION = 1;
const NONCE = 12;
const SEND = {host: 'aterus relay v1 host->phone', phone: 'aterus relay v1 phone->host'};

const subtle = () => globalThis.crypto.subtle;

export function toBase64url(bytes) {
  let text = '';
  for (const byte of new Uint8Array(bytes)) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64url(text) {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}

// A fresh key pair per pairing. Re-pairing a phone therefore rotates the keys without anybody
// having to ask for it, and a key that leaks stops being useful the next time you pair.
export async function generate() {
  // Not extractable. The public half of an ECDH pair can always be exported; the private half
  // cannot be read back out by any script, including a shell update that should not have shipped.
  const pair = await subtle().generateKey({name: 'ECDH', namedCurve: 'P-256'}, false, ['deriveBits']);
  const raw = await subtle().exportKey('raw', pair.publicKey);
  return {privateKey: pair.privateKey, publicKey: pair.publicKey, public: toBase64url(raw)};
}

export async function importPublic(text) {
  return subtle().importKey('raw', fromBase64url(text), {name: 'ECDH', namedCurve: 'P-256'}, true, []);
}

// The salt is the two public keys, in a fixed order, hashed. It binds the keys that will be used
// to the secret that is derived from them, and it costs no extra round trip to agree on.
async function salt(hostPublic, phonePublic) {
  const host = fromBase64url(hostPublic), phone = fromBase64url(phonePublic);
  const joined = new Uint8Array(host.length + phone.length);
  joined.set(host, 0);
  joined.set(phone, host.length);
  return new Uint8Array(await subtle().digest('SHA-256', joined));
}

async function key(secret, material, info) {
  const bits = await subtle().deriveBits(
    {name: 'HKDF', hash: 'SHA-256', salt: material, info: new TextEncoder().encode(info)}, secret, 256);
  return subtle().importKey('raw', bits, {name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']);
}

// `role` is which end this is. Each end seals with its own direction's key and opens with the
// other's, so the two ends derive the same pair of keys and use them the opposite way round.
export async function derive(privateKey, peerPublic, role, ownPublic) {
  const peer = await importPublic(peerPublic);
  const bits = await subtle().deriveBits({name: 'ECDH', public: peer}, privateKey, 256);
  const secret = await subtle().importKey('raw', bits, 'HKDF', false, ['deriveBits']);
  const material = role === 'host' ? await salt(ownPublic, peerPublic) : await salt(peerPublic, ownPublic);
  return {
    send: await key(secret, material, SEND[role]),
    receive: await key(secret, material, SEND[role === 'host' ? 'phone' : 'host']),
  };
}

export async function seal(sending, plaintext) {
  const nonce = globalThis.crypto.getRandomValues(new Uint8Array(NONCE));
  const sealed = new Uint8Array(await subtle().encrypt({name: 'AES-GCM', iv: nonce}, sending, plaintext));
  const frame = new Uint8Array(1 + NONCE + sealed.length);
  frame[0] = VERSION;
  frame.set(nonce, 1);
  frame.set(sealed, 1 + NONCE);
  return frame;
}

export async function open(receiving, frame) {
  const bytes = new Uint8Array(frame);
  if (bytes.length <= 1 + NONCE || bytes[0] !== VERSION) throw new Error('Unreadable frame');
  const plain = await subtle().decrypt(
    {name: 'AES-GCM', iv: bytes.subarray(1, 1 + NONCE)}, receiving, bytes.subarray(1 + NONCE));
  return new Uint8Array(plain);
}
