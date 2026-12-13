'use strict';
// The relay, held to the four things it claims: room ids it does not issue, one door, two
// parties, and no path a readable frame can take. Fixtures only — no network, no wrangler, and
// no Cloudflare account, so this runs the same on a laptop as in CI.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');

const ROOT = path.join(__dirname, '..');
const ROOM = 'A'.repeat(43);            // a well-formed room id: 32 bytes of base64url
const OTHER = 'B'.repeat(43);

// ---- The Cloudflare runtime, as much of it as this Worker touches.
class FakeSocket {
  constructor(name) { this.name = name; this.sent = []; this.closed = null; }
  send(message) { assert.equal(this.closed, null, this.name + ' was sent a frame after closing'); this.sent.push(message); }
  close(code, reason) { this.closed = {code, reason}; }
  // The Worker must never call this: a socket accepted this way keeps the object awake.
  accept() { throw new Error('ws.accept() would stop the object hibernating'); }
}

class FakeState {
  constructor() { this.sockets = new Map(); this.storageCalls = []; }
  acceptWebSocket(ws, tags) { this.sockets.set(ws, tags); }
  getWebSockets(tag) { return [...this.sockets].filter(([, tags]) => tags.includes(tag)).map(([ws]) => ws); }
  getTags(ws) { return this.sockets.get(ws) || []; }
  // Any use of storage is recorded rather than implemented: the object is supposed to hold the
  // two sockets and nothing else.
  get storage() { const calls = this.storageCalls; return new Proxy({}, {get: (_, name) => (...args) => { calls.push([name, args]); }}); }
}

function install() {
  globalThis.WebSocketPair = function WebSocketPair() {
    const client = new FakeSocket('client'), server = new FakeSocket('server');
    client.peer = server; server.peer = client;
    return {0: client, 1: server};
  };
  // Node refuses to construct a 101 response, which is exactly what a WebSocket upgrade is.
  globalThis.Response = class FakeResponse {
    constructor(body, init = {}) { this.body = body; this.status = init.status || 200; this.webSocket = init.webSocket || null; }
  };
}

const request = (url, {upgrade = true} = {}) => ({
  url,
  headers: {get: name => (name === 'Upgrade' && upgrade ? 'websocket' : null)},
});

(async () => {
  install();
  const {default: worker, Room, CLOSE} = await import(pathToFileURL(path.join(ROOT, 'relay/src/worker.mjs')).href);

  // ---- One door. Everything that is not a WebSocket upgrade to a well-formed room is refused,
  // and refused before any Durable Object is reached.
  const reached = [];
  const env = {ROOM: {
    idFromName(name) { return {name}; },
    get(id) { reached.push(id.name); return {fetch: async req => new Room(new FakeState()).fetch(req)}; },
  }};
  const status = async (url, options) => (await worker.fetch(request(url, options), env)).status;

  assert.equal(await status('https://r.example/'), 404, 'the root is not a room');
  assert.equal(await status('https://r.example/r/'), 404, 'an empty room id is not a room');
  assert.equal(await status('https://r.example/r/short'), 404, 'a short room id is refused');
  assert.equal(await status('https://r.example/r/' + 'A'.repeat(44)), 404, 'an over-long room id is refused');
  assert.equal(await status('https://r.example/r/' + '.'.repeat(43)), 404, 'a room id outside base64url is refused');
  assert.equal(await status('https://r.example/r/' + ROOM + '/anything'), 404, 'there is nothing below a room');
  assert.equal(await status('https://r.example/rooms', {upgrade: false}), 404, 'there is no endpoint that issues a room');
  assert.deepEqual(reached, [], 'a refused request never reaches a Durable Object');

  assert.equal(await status('https://r.example/r/' + ROOM + '?role=host', {upgrade: false}), 426, 'only a WebSocket is served');
  assert.equal(await status('https://r.example/r/' + ROOM), 400, 'a role is required');
  assert.equal(await status('https://r.example/r/' + ROOM + '?role=watcher'), 400, 'an unknown role is refused');
  assert.deepEqual(reached, [], 'none of those reached a Durable Object either');

  // ---- The relay serves no part of the app, and that is load-bearing. The signed shell
  // detects tampering with the shell files only while the service worker doing the checking is
  // itself unchanged: sw.js is not covered by the signature it verifies, and a browser takes a
  // fresh sw.js from the origin whenever it likes, which no worker can refuse. An origin that
  // serves sw.js can therefore serve one with the checks taken out. The relay is kept out of
  // that position the only way that holds — by having nothing to serve. Every shell path,
  // sw.js included, is a 404 here. The list is read from the host so that a file added to the
  // shell is covered on the day it is added, not the day somebody remembers this test.
  const hosted = fs.readFileSync(path.join(ROOT, 'host', 'http_server.py'), 'utf8');
  const listed = /SHELL_FILES = \(([\s\S]*?)\n\)/.exec(hosted);
  assert.ok(listed, 'the host still lists its shell files in a tuple');
  const shell = listed[1].split('\n').map(line => line.replace(/#.*$/, '')).join('\n')
    .match(/'[^']+'/g).map(name => name.slice(1, -1));
  assert.ok(shell.includes('sw.js'), 'sw.js is one of the files the host serves');
  assert.ok(shell.includes('js/main.js'), 'so is the shell JavaScript');
  assert.ok(shell.length > 40, 'the whole list was read, not a fragment of it: ' + shell.length);
  for (const name of ['', 'index.html', ...shell]) {
    assert.equal(await status('https://r.example/' + name, {upgrade: false}), 404,
      'the relay does not serve /' + name);
    // And not to an upgrade request either, in case a shell path is ever shaped like a room.
    assert.equal(await status('https://r.example/' + name), 404,
      'the relay does not serve /' + name + ' to a WebSocket request');
  }
  assert.deepEqual(reached, [], 'no request for a shell file reached a Durable Object');

  // ---- Routing: the room id names the object, so the same id is the same room and a different
  // id is a different one. This is the whole addressing scheme.
  assert.equal(await status('https://r.example/r/' + ROOM + '?role=host'), 101);
  assert.equal(await status('https://r.example/r/' + ROOM + '?role=phone'), 101);
  assert.equal(await status('https://r.example/r/' + OTHER + '?role=host'), 101);
  assert.deepEqual(reached, [ROOM, ROOM, OTHER], 'the room id, and only the room id, names the object');

  // ---- A room, with both parties in it.
  const state = new FakeState();
  const room = new Room(state);
  const join = async role => {
    const response = await room.fetch(request('https://r.example/r/' + ROOM + '?role=' + role));
    assert.equal(response.status, 101, role + ' gets an upgrade');
    assert.ok(response.webSocket, role + ' gets a socket back');
    return response.webSocket.peer;  // the server side, the one the object holds
  };
  const host = await join('host');
  const phone = await join('phone');
  assert.deepEqual(state.getTags(host), ['host']);
  assert.deepEqual(state.getTags(phone), ['phone']);

  // ---- Opaque bytes cross; readable ones do not.
  const sealed = new Uint8Array([0, 1, 2, 250]).buffer;
  room.webSocketMessage(host, sealed);
  assert.deepEqual(phone.sent, [sealed], 'a frame from the computer reaches the phone, unchanged');
  assert.deepEqual(host.sent, [], 'and is not echoed back to the sender');
  room.webSocketMessage(phone, sealed);
  assert.deepEqual(host.sent, [sealed], 'a frame from the phone reaches the computer');

  room.webSocketMessage(host, 'hello');
  assert.deepEqual(phone.sent, [sealed], 'a text frame is not forwarded');
  assert.equal(host.closed.code, CLOSE.textFrame, 'the sender is closed instead');
  assert.deepEqual(state.storageCalls, [], 'the room holds the two sockets and writes nothing');

  // ---- Two parties, never three. A second computer takes the role and the first is closed,
  // because whoever knows the room id owns it and a restarted computer must get back in.
  const fresh = new FakeState();
  const busy = new Room(fresh);
  const first = (await busy.fetch(request('https://r.example/r/' + ROOM + '?role=host'))).webSocket.peer;
  const second = (await busy.fetch(request('https://r.example/r/' + ROOM + '?role=host'))).webSocket.peer;
  assert.equal(first.closed.code, CLOSE.replaced, 'the previous computer is closed');
  assert.equal(second.closed, null, 'the new one is live');
  assert.equal(fresh.getWebSockets('host').length, 2, 'the closed socket is the runtime’s to forget, not ours');
  const waiting = (await busy.fetch(request('https://r.example/r/' + ROOM + '?role=phone'))).webSocket.peer;
  assert.equal(waiting.closed, null);

  // ---- A socket with no peer says so, with a close code rather than a message: a message from
  // the relay would be the one frame the relay wrote, and there is no place for one.
  const parting = new FakeState();
  const pair = new Room(parting);
  const leaving = (await pair.fetch(request('https://r.example/r/' + ROOM + '?role=host'))).webSocket.peer;
  const left = (await pair.fetch(request('https://r.example/r/' + ROOM + '?role=phone'))).webSocket.peer;
  pair.webSocketClose(leaving);
  assert.equal(left.closed.code, CLOSE.peerGone, 'the phone is told the computer went away');
  assert.deepEqual(left.sent, [], 'and told with a close code, not a frame');

  const broken = new FakeState();
  const errored = new Room(broken);
  const a = (await errored.fetch(request('https://r.example/r/' + ROOM + '?role=host'))).webSocket.peer;
  const b = (await errored.fetch(request('https://r.example/r/' + ROOM + '?role=phone'))).webSocket.peer;
  errored.webSocketError(b);
  assert.equal(a.closed.code, CLOSE.peerGone, 'an errored socket parts the same way a closed one does');

  // A frame sent into a room with nobody else in it goes nowhere, and does not throw.
  const alone = new Room(new FakeState());
  const only = (await alone.fetch(request('https://r.example/r/' + ROOM + '?role=host'))).webSocket.peer;
  alone.webSocketMessage(only, sealed);
  assert.deepEqual(only.sent, [], 'a frame with no peer is dropped, not echoed');

  // ---- Hibernation, read off the source: an object that cannot hibernate spends the whole
  // daily duration allowance whether anyone is using it or not.
  const source = fs.readFileSync(path.join(ROOT, 'relay/src/worker.mjs'), 'utf8');
  // Comments are stripped first: a rule that a comment can satisfy is not a rule.
  const code = source.split('\n').filter(line => !/^\s*\/\//.test(line)).map(line => line.replace(/\s+\/\/.*$/, '')).join('\n');
  assert.match(code, /state\.acceptWebSocket\(/, 'sockets are accepted through the Hibernation API');
  assert.doesNotMatch(code, /\.accept\(\)/, 'no raw socket accept');
  for (const timer of ['setInterval', 'setTimeout', 'setAlarm']) {
    assert.ok(!code.includes(timer), 'no ' + timer + ': a timer keeps the object awake');
  }
  assert.ok(!/\bfetch\(['\"`]http/.test(code), 'the relay calls nobody');

  // ---- The deployment config says the same things the code does.
  const config = fs.readFileSync(path.join(ROOT, 'relay/wrangler.toml'), 'utf8');
  assert.match(config, /^main = "src\/worker\.mjs"$/m, 'the Worker entry');
  assert.match(config, /^compatibility_date = "\d{4}-\d{2}-\d{2}"$/m, 'a pinned compatibility date');
  assert.match(config, /^name = "ROOM"$/m, 'the binding the Worker reads');
  assert.match(config, /^class_name = "Room"$/m);
  // The Free plan offers the SQLite backend only, and a class cannot change backend later.
  assert.match(config, /new_sqlite_classes = \["Room"\]/, 'the room is a SQLite-backed class from its first migration');
  for (const binding of ['kv_namespaces', 'r2_buckets', 'd1_databases', 'analytics_engine', 'queues', 'vars']) {
    assert.ok(!config.includes(binding), 'no ' + binding + ' binding: data cannot go where there is no door');
  }

  // ---- What the relay carries, it cannot read. The frames here are the real ones from
  // host/tests/seal-vectors.json, sealed by the browser's half of the channel, and the room is
  // handed them exactly as a paired computer would send them.
  const vectors = JSON.parse(fs.readFileSync(path.join(ROOT, 'host/tests/seal-vectors.json'), 'utf8'));
  const unb64 = value => Buffer.from(value, 'base64url');
  const sealedRoom = new Room(new FakeState());
  const sender = (await sealedRoom.fetch(request('https://r.example/r/' + ROOM + '?role=host'))).webSocket.peer;
  const receiver = (await sealedRoom.fetch(request('https://r.example/r/' + ROOM + '?role=phone'))).webSocket.peer;

  for (const vector of vectors.frames) {
    const frame = unb64(vector.frame);
    const plaintext = unb64(vector.plaintext);
    sealedRoom.webSocketMessage(sender, frame.buffer.slice(frame.byteOffset, frame.byteOffset + frame.byteLength));
    const forwarded = Buffer.from(receiver.sent.at(-1));
    assert.ok(forwarded.equals(frame), 'the frame crosses unchanged');
    // Every run of four bytes or more of the message, looked for in what the relay forwarded.
    for (let length = 4; length <= plaintext.length; length++) {
      for (let start = 0; start + length <= plaintext.length; start++) {
        assert.ok(!forwarded.includes(plaintext.subarray(start, start + length)),
          'the relay forwarded a piece of the plaintext: ' + JSON.stringify(plaintext.subarray(start, start + length).toString()));
      }
    }
  }
  // The room is the only thing that saw those frames, and it kept none of them.
  assert.deepEqual(sealedRoom.state.storageCalls, [], 'the relay stores nothing it carried');
  assert.ok(!('keys' in sealedRoom) && !('secret' in sealedRoom), 'the relay holds no key to read them with');
  assert.ok(!fs.readFileSync(path.join(ROOT, 'relay/src/worker.mjs'), 'utf8').includes('crypto'),
    'the relay has no use for a cipher: it never looks inside a frame');

  // ---- A relay that keeps a copy of a frame and sends it again is the attack the counter
  // exists for, and "typed input" or "yes" replayed is a real instruction the second time. So
  // let the relay do exactly that, and watch the far end take the first copy and refuse the
  // second. Nothing in this depends on the relay behaving.
  globalThis.btoa = data => Buffer.from(data, 'binary').toString('base64');
  globalThis.atob = data => Buffer.from(data, 'base64').toString('binary');
  const seal = await import(pathToFileURL(path.join(ROOT, 'host/public/js/seal.js')).href);
  const {subtle} = require('node:crypto').webcrypto;
  const privateKey = who => subtle.importKey('jwk',
    {kty: 'EC', crv: 'P-256', d: vectors[who].d, x: vectors[who].x, y: vectors[who].y},
    {name: 'ECDH', namedCurve: 'P-256'}, true, ['deriveBits']);
  const hostKeys = await seal.derive(await privateKey('host'), vectors.phone.public, 'host', vectors.host.public);
  const phoneKeys = await seal.derive(await privateKey('phone'), vectors.host.public, 'phone', vectors.phone.public);
  const computer = seal.channel({send: hostKeys.send, receive: hostKeys.receive, room: vectors.room});
  const device = seal.channel({send: phoneKeys.send, receive: phoneKeys.receive, room: vectors.room});

  const replayRoom = new Room(new FakeState());
  const computerSocket = (await replayRoom.fetch(request('https://r.example/r/' + vectors.room + '?role=host'))).webSocket.peer;
  const phoneSocket = (await replayRoom.fetch(request('https://r.example/r/' + vectors.room + '?role=phone'))).webSocket.peer;
  const buffer = bytes => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const instruction = 'deploy to production\n';
  const typed = await computer.seal(new TextEncoder().encode(instruction));
  replayRoom.webSocketMessage(computerSocket, buffer(typed));
  replayRoom.webSocketMessage(computerSocket, buffer(typed));
  assert.equal(phoneSocket.sent.length, 2, 'the relay did forward the same frame twice');
  assert.equal(Buffer.from(await device.open(Buffer.from(phoneSocket.sent[0]))).toString(), instruction,
    'the first copy is the instruction');
  await assert.rejects(() => device.open(Buffer.from(phoneSocket.sent[1])),
    'and the second is refused rather than obeyed again');
  assert.equal(device.received, 1, 'the refused copy did not move the mark');

  // The same frame offered as a frame of another room is refused too, so a relay holding several
  // rooms cannot move one room's traffic into another.
  const elsewhere = seal.channel({send: phoneKeys.send, receive: phoneKeys.receive, room: vectors.otherRoom});
  await assert.rejects(() => elsewhere.open(Buffer.from(phoneSocket.sent[0])), 'a frame of another room is refused');

  // ---- What one room may push through a Worker somebody else pays for. A cap and a rate are
  // only worth having if they are measured before the frame is forwarded, and if a frame that
  // exceeds them reaches nobody. The clock is injected, so none of this waits on real seconds.
  let clock = 1_000_000;
  const limited = () => {
    const room = new Room(new FakeState(), {}, () => clock);
    return room;
  };
  const sockets = async room => [
    (await room.fetch(request('https://r.example/r/' + ROOM + '?role=host'))).webSocket.peer,
    (await room.fetch(request('https://r.example/r/' + ROOM + '?role=phone'))).webSocket.peer,
  ];
  const frameOf = size => new ArrayBuffer(size);

  // A frame over the cap is closed on, and the far end never sees it.
  const capped = limited();
  const [big, watching] = await sockets(capped);
  capped.webSocketMessage(big, frameOf(256 * 1024 + 1));
  assert.equal(big.closed?.code, CLOSE.tooLarge, 'a frame over the cap closes the socket that sent it');
  assert.equal(watching.sent.length, 0, 'and the far end never saw it');

  // A frame exactly at the cap is carried: the limit is a limit, not a margin.
  const atTheLine = limited();
  const [exact, peer] = await sockets(atTheLine);
  atTheLine.webSocketMessage(exact, frameOf(256 * 1024));
  assert.equal(exact.closed, null, 'a frame exactly at the cap is allowed');
  assert.equal(peer.sent.length, 1, 'and it is forwarded');

  // A room that sends more than its burst of frames is told the relay is busy, and the frame
  // that crossed the line is not forwarded either.
  const flooding = limited();
  const [fast, quiet] = await sockets(flooding);
  for (let i = 0; i < 600; i++) flooding.webSocketMessage(fast, frameOf(1));
  assert.equal(fast.closed, null, 'the burst itself is allowed: 600 frames is the burst');
  assert.equal(quiet.sent.length, 600, 'all 600 were forwarded');
  flooding.webSocketMessage(fast, frameOf(1));
  assert.equal(fast.closed?.code, CLOSE.tooBusy, 'the 601st in the same instant is refused');
  assert.equal(quiet.sent.length, 600, 'and it was not forwarded');

  // Waiting earns the budget back, so an ordinary session that pauses is never punished for
  // what it sent a second ago.
  const recovering = limited();
  const [steady, listening] = await sockets(recovering);
  for (let i = 0; i < 600; i++) recovering.webSocketMessage(steady, frameOf(1));
  clock += 1000;                                  // one second: 200 frames back
  for (let i = 0; i < 200; i++) recovering.webSocketMessage(steady, frameOf(1));
  assert.equal(steady.closed, null, 'a second of waiting earns the frames back');
  assert.equal(listening.sent.length, 800, 'and all of them crossed');

  // Bytes are budgeted separately from frames, so a few very large frames are caught even though
  // the frame count is nowhere near its burst.
  const heavy = limited();
  const [bulk, far] = await sockets(heavy);
  for (let i = 0; i < 16; i++) heavy.webSocketMessage(bulk, frameOf(256 * 1024));   // 4 MiB: the burst
  assert.equal(bulk.closed, null, '16 full frames is exactly the byte burst');
  heavy.webSocketMessage(bulk, frameOf(256 * 1024));
  assert.equal(bulk.closed?.code, CLOSE.tooBusy, 'the next full frame is over the byte budget');
  assert.equal(far.sent.length, 16, 'and the far end got only what was within budget');

  // Each room has its own budget. A room that is being hammered must not be able to close the
  // socket of a room that is behaving.
  const noisy = limited();
  const calm = limited();
  const [loud] = await sockets(noisy);
  const [polite, politePeer] = await sockets(calm);
  for (let i = 0; i < 601; i++) noisy.webSocketMessage(loud, frameOf(1));
  assert.equal(loud.closed?.code, CLOSE.tooBusy, 'the noisy room is stopped');
  calm.webSocketMessage(polite, frameOf(1));
  assert.equal(polite.closed, null, 'the quiet room is untouched');
  assert.equal(politePeer.sent.length, 1, 'and still carrying');

  // Counting what crossed is not the same as keeping it. The limiter lives in memory on the
  // object; nothing about a room's traffic is written down.
  assert.deepEqual(noisy.state.storageCalls, [], 'the relay writes down no part of what it counted');

  // Both new codes have text a person can read. A close with nothing to show for it is a phone
  // that silently stops working.
  const problems = fs.readFileSync(path.join(ROOT, 'host/public/js/problems.js'), 'utf8');
  for (const code of ['RELAY_BUSY', 'RELAY_FRAME_TOO_LARGE']) {
    assert.match(problems, new RegExp('^  ' + code + ": '[^']{40,}',$", 'm'), code + ' has fixed, friendly text');
  }

  console.log('PASS: relay routes by room id alone, serves one WebSocket door, holds two parties, serves no part of the app shell, forwards only sealed bytes, keeps the object hibernatable, carries sealed frames it cannot read, cannot make a frame count twice by sending it twice, and holds each room to a frame size, a frame rate and a byte rate it cannot write down (fixtures only)');
})().catch(error => { console.error(error); process.exitCode = 1; });
