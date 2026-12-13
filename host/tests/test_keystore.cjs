'use strict';
// What a phone keeps between visits, and what it refuses to read back. Fixtures only: a
// stand-in for IndexedDB, and real WebCrypto keys so that a non-extractable key really is the
// thing being stored.
const assert = require('node:assert/strict');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {createIndexedDB} = require('./fixtures/idb.cjs');

const ROOT = path.join(__dirname, '..', '..');
const ROOM = 'A'.repeat(43);
const load = suffix => import(pathToFileURL(path.join(ROOT, 'host/public/js/keystore.js')).href + (suffix || ''));

function setGlobal(name, value) {
  Object.defineProperty(globalThis, name, {value, configurable: true, writable: true});
}

(async () => {
  const {subtle} = require('node:crypto').webcrypto;
  // A real AES-GCM key, created the way seal.js creates them: not extractable.
  const secret = async () => subtle.importKey('raw', new Uint8Array(32), {name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']);
  const send = await secret();
  const receive = await secret();
  await assert.rejects(() => subtle.exportKey('raw', send), 'the key under test cannot be read back out');

  const record = {room: ROOM, send, receive, sent: 3, received: 7};

  // ---- The ordinary life of a channel: written down, read back, given up.
  {
    const store = createIndexedDB();
    setGlobal('indexedDB', store);
    const keystore = await load('?plain');
    assert.equal(await keystore.loadChannel(), null, 'nothing is kept before anything is saved');
    assert.equal(await keystore.saveChannel(record), true);
    const back = await keystore.loadChannel();
    assert.equal(back.room, ROOM);
    assert.equal(back.send, send, 'the key comes back as a key, never as bytes');
    assert.equal(back.receive, receive);
    assert.deepEqual([back.sent, back.received], [3, 7], 'and the counters come back with it');
    assert.equal(await keystore.clearChannel(), true);
    assert.equal(await keystore.loadChannel(), null, 'cleared is gone');
    assert.equal(store.data.size, 0, 'and gone from storage, not merely hidden from the page');
  }

  // ---- Nothing in storage is trusted to be a channel. The dangerous shape is a record whose
  // counters are missing: read as a channel, it would be one that believes it has accepted no
  // frames, and would take an old frame as a new instruction.
  {
    for (const [name, bad] of [
      ['no counters', {room: ROOM, send, receive}],
      ['counters that are not numbers', {room: ROOM, send, receive, sent: '3', received: 7}],
      ['a negative counter', {room: ROOM, send, receive, sent: -1, received: 0}],
      ['bytes where a key should be', {room: ROOM, send: new Uint8Array(32), receive, sent: 1, received: 1}],
      ['a plain object pretending to be a key', {room: ROOM, send: {type: 'secret', algorithm: {}}, receive, sent: 1, received: 1}],
      ['no room', {send, receive, sent: 1, received: 1}],
      ['an empty room', {room: '', send, receive, sent: 1, received: 1}],
      ['not an object at all', 'relay'],
    ]) {
      const store = createIndexedDB({data: new Map([['relay', bad]])});
      setGlobal('indexedDB', store);
      const keystore = await load('?bad=' + encodeURIComponent(name));
      assert.equal(await keystore.loadChannel(), null, name + ' is not read back as a channel');
      assert.equal(store.data.size, 0, name + ' is cleared out rather than left to be read later');
    }
  }

  // ---- A browser with no storage at all. The phone still pairs and still works; it just does
  // not remember, and says so by answering false rather than by throwing.
  {
    setGlobal('indexedDB', undefined);
    const keystore = await load('?none');
    assert.equal(await keystore.saveChannel(record), false, 'nothing was kept, and the caller is told');
    assert.equal(await keystore.loadChannel(), null);
    assert.equal(await keystore.clearChannel(), true, 'there is nothing to clear, which counts as cleared');
  }

  // ---- Storage that refuses. Saving failing is a phone that forgets; it is not a failure to
  // pair, so it answers false. Opening failing is the same.
  for (const [name, fail] of [['put', {put: true}], ['open', {open: true}], ['transaction', {transaction: true}], ['blocked', {blocked: true}]]) {
    setGlobal('indexedDB', createIndexedDB({fail}));
    const keystore = await load('?fail=' + name);
    assert.equal(await keystore.saveChannel(record), false, 'a storage that refuses to ' + name + ' keeps nothing');
    assert.equal(await keystore.loadChannel(), null, 'and reads nothing back');
  }

  // ---- Clearing is the one of these that matters for security: a revoked device must not keep
  // its key. If the record cannot be deleted one row at a time, the whole database goes.
  {
    const store = createIndexedDB({data: new Map([['relay', record]]), fail: {delete: true}});
    setGlobal('indexedDB', store);
    const keystore = await load('?stubborn');
    assert.equal(await keystore.clearChannel(), true, 'the key is gone one way or another');
    assert.equal(store.dropped, 1, 'the whole database was dropped when the row would not go');
    assert.equal(store.data.size, 0);
  }
  {
    // And when even that fails, it says so rather than reporting success.
    const store = createIndexedDB({data: new Map([['relay', record]]), fail: {delete: true, deleteDatabase: true}});
    setGlobal('indexedDB', store);
    const keystore = await load('?immovable');
    assert.equal(await keystore.clearChannel(), false, 'a storage that will not let go is reported, not hidden');
  }

  // ---- The database is closed after every operation, so a reload is not blocked by the page
  // that wrote the record.
  {
    const store = createIndexedDB();
    setGlobal('indexedDB', store);
    const keystore = await load('?closing');
    await keystore.saveChannel(record);
    await keystore.loadChannel();
    await keystore.clearChannel();
    assert.equal(store.closed, 3, 'every open is closed again');
  }

  console.log('PASS: a phone keeps its non-extractable keys, room and counters between visits, refuses anything in storage that is not exactly that record, gives them up when signed out or revoked, and works without storage at all (fixtures only)');
})().catch(error => { console.error(error); process.exitCode = 1; });
