// The phone's half of the sealed channel. The relay carries these frames and cannot read them:
// it never holds a key, and every frame that crosses it is ciphertext with a tag.
//
// P-256 ECDH agrees a secret during pairing — the step the owner already confirms by typing six
// digits on the computer — and HKDF-SHA256 turns it into two AES-256-GCM keys, one per
// direction. Two keys rather than one means a frame can never be replayed back at the party that
// sent it: the other direction's key simply will not open it.

const VERSION = 1;
const NONCE = 12;
const COUNTER = 8;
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

// What a frame is bound to besides its own bytes: the version, the counter and the room id.
//
// A random nonce keeps two frames from looking alike. It does not keep one from being sent
// twice, and typed input or an approval replayed is a real instruction the second time as well.
// So the counter sits inside the tag's reach, and so does the room — which is what keeps a frame
// recorded in one room from being offered as a frame of another.
export function extra(room, counter) {
  if (typeof room !== 'string' || !room) throw new Error('A room is a non-empty id');
  if (!Number.isSafeInteger(counter) || counter < 1) throw new Error('A counter is a whole number from 1 upwards');
  const id = new TextEncoder().encode(room);
  const bytes = new Uint8Array(1 + COUNTER + id.length);
  bytes[0] = VERSION;
  new DataView(bytes.buffer).setBigUint64(1, BigInt(counter));
  bytes.set(id, 1 + COUNTER);
  return bytes;
}

export async function seal(sending, plaintext, room, counter) {
  const header = extra(room, counter);
  const nonce = globalThis.crypto.getRandomValues(new Uint8Array(NONCE));
  const sealed = new Uint8Array(await subtle().encrypt(
    {name: 'AES-GCM', iv: nonce, additionalData: header}, sending, plaintext));
  const frame = new Uint8Array(1 + COUNTER + NONCE + sealed.length);
  frame.set(header.subarray(0, 1 + COUNTER), 0);
  frame.set(nonce, 1 + COUNTER);
  frame.set(sealed, 1 + COUNTER + NONCE);
  return frame;
}

// Returns {plaintext, counter}. `last` is the highest counter this direction has accepted; a
// frame at or below it is refused before the caller ever sees it, so a replayed frame and one
// that arrives out of order are refused by the same rule. The relay may repeat and reorder what
// crosses it, and neither is given the benefit of the doubt.
export async function open(receiving, frame, room, last = 0) {
  const bytes = new Uint8Array(frame);
  if (bytes.length <= 1 + COUNTER + NONCE || bytes[0] !== VERSION) throw new Error('Unreadable frame');
  const counter = Number(new DataView(bytes.buffer, bytes.byteOffset).getBigUint64(1));
  if (!Number.isSafeInteger(counter)) throw new Error('Unreadable frame');
  if (counter <= last) throw new Error('Frame already seen');
  const plain = await subtle().decrypt(
    {name: 'AES-GCM', iv: bytes.subarray(1 + COUNTER, 1 + COUNTER + NONCE), additionalData: extra(room, counter)},
    receiving, bytes.subarray(1 + COUNTER + NONCE));
  return {plaintext: new Uint8Array(plain), counter};
}

// The two keys, the room and the counters together: the one place the replay rule lives, so no
// caller has to remember it. Counters are plain numbers so they can be written down and read
// back when the phone reopens.
//
// `remember` is called with the whole record whenever a counter moves, and awaited before the
// frame is handed over or the plaintext returned. Awaiting it is the point: a counter that is
// only in memory is a counter that a crash resets, and a receiver that has forgotten what it
// accepted will accept it again. A phone with no storage passes nothing and runs as before.
export function channel({send, receive, room, sent = 0, received = 0, remember}) {
  const state = {send, receive, room, sent, received};
  const record = () => ({room: state.room, send: state.send, receive: state.receive,
    sent: state.sent, received: state.received});
  const kept = async () => { if (remember) await remember(record()); };
  return {
    get sent() { return state.sent; },
    get received() { return state.received; },
    get room() { return state.room; },
    record,
    async seal(plaintext) {
      const frame = await seal(state.send, plaintext, state.room, state.sent + 1);
      state.sent += 1;
      await kept();
      return frame;
    },
    async open(frame) {
      const {plaintext, counter} = await open(state.receive, frame, state.room, state.received);
      state.received = counter;
      await kept();
      return plaintext;
    },
  };
}
