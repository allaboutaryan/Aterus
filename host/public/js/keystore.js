// Where a paired phone keeps its sealed channel between visits.
//
// The channel is agreed once, during the pairing the owner approves with six digits. Keeping it
// only in page memory meant that closing the Home Screen icon threw it away, and the phone had
// to be paired again to come back through the relay — which is not a security property, just a
// phone that forgets.
//
// IndexedDB stores a CryptoKey as a key, not as bytes: a non-extractable key goes in and comes
// back still non-extractable, and no script ever sees the material, including this one. That is
// the whole reason this is IndexedDB and not localStorage, which could only have held the key if
// the key could be exported — which is exactly what we do not want of it.
//
// The counters are stored beside the keys, because a counter that resets is a replay waiting to
// be accepted: a phone that came back believing it had seen nothing would take an old frame as a
// new instruction. They are written before a sealed frame is handed out and before an opened one
// is acted on, so what survives a crash is never behind what was sent or accepted.
const DB = 'aterus';
const STORE = 'channel';
const KEY = 'relay';

const unavailable = () => !globalThis.indexedDB;

function database() {
  return new Promise((resolve, reject) => {
    const opening = globalThis.indexedDB.open(DB, 1);
    opening.onupgradeneeded = () => {
      const db = opening.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () => reject(opening.error || new Error('Storage is not available'));
    opening.onblocked = () => reject(new Error('Storage is busy'));
  });
}

async function work(mode, act) {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const call = act(db.transaction(STORE, mode).objectStore(STORE));
      call.onsuccess = () => resolve(call.result);
      call.onerror = () => reject(call.error || new Error('Storage failed'));
    });
  } finally {
    if (db.close) db.close();
  }
}

// A key, and nothing that merely resembles one. This is the constructor check rather than a
// look at the fields, because an object with a `type` and an `algorithm` is trivial to write and
// a CryptoKey is not: whatever is in the store either came from the browser's own key machinery
// or it is not a key. A browser with no CryptoKey has no WebCrypto, so it has no channel either.
const isKey = value => !!globalThis.CryptoKey && value instanceof globalThis.CryptoKey;

const counted = value => Number.isSafeInteger(value) && value >= 0;

// Anything that is not exactly the record this module wrote is treated as nothing. A record with
// its counters missing is the dangerous shape — it would come back as a channel that believes it
// has accepted no frames — so it is refused rather than repaired.
function sound(record) {
  return !!record && typeof record === 'object'
    && typeof record.room === 'string' && record.room !== ''
    && isKey(record.send) && isKey(record.receive)
    && counted(record.sent) && counted(record.received);
}

// true when the channel is on this device for next time; false when this browser will not keep
// it. False is not a failure to pair — the phone works, it just will not remember.
export async function saveChannel({room, send, receive, sent, received}) {
  if (unavailable()) return false;
  try {
    await work('readwrite', store => store.put({room, send, receive, sent, received}, KEY));
    return true;
  } catch (error) {
    return false;
  }
}

export async function loadChannel() {
  if (unavailable()) return null;
  try {
    const record = await work('readonly', store => store.get(KEY));
    if (sound(record)) return record;
    // Something is in there that this module did not write, or wrote in an older shape. It is
    // not a channel, and leaving it would invite reading it as one later.
    if (record !== undefined) await clearChannel();
    return null;
  } catch (error) {
    return null;
  }
}

// Called when this device signs out and when the computer has revoked it. Both mean the same
// thing: the keys on this phone are no longer a way in, and keeping them would be keeping a key
// to a lock that has been changed.
export async function clearChannel() {
  if (unavailable()) return true;
  try {
    await work('readwrite', store => store.delete(KEY));
    return true;
  } catch (error) {
    // The record could not be deleted one row at a time. Take the whole database instead, rather
    // than leave a revoked device holding its key.
    try {
      await new Promise((resolve, reject) => {
        const dropping = globalThis.indexedDB.deleteDatabase(DB);
        dropping.onsuccess = () => resolve();
        dropping.onerror = () => reject(dropping.error || new Error('Storage failed'));
        dropping.onblocked = () => resolve();
      });
      return true;
    } catch (fallback) {
      return false;
    }
  }
}
