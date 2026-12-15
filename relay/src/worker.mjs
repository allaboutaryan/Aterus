// The Aterus relay. A phone's Home Screen icon points at https://<worker>/r/<room> and keeps
// working across computer restarts, which a quick tunnel's throwaway hostname cannot do.
//
// What this can see: that a room exists, that two parties are connected, how many bytes moved
// and when. What it cannot see: a prompt, a file name, a path, terminal output, or which agent
// is running. That is not a promise about intentions — it is a property of the code below. The
// relay forwards frames it never looks inside, and refuses any frame it could read.
'use strict';

// A room id is 32 random bytes in base64url: 256 bits, generated on the computer, never issued
// by this Worker. There is no endpoint that creates one, so there is nothing here to provision,
// enumerate or exhaust — a room exists exactly when someone who knows its id connects.
const ROOM_ID = /^[A-Za-z0-9_-]{43}$/;
const ROLES = ['host', 'phone'];

// Close codes, in the 4000-4999 range applications own. Presence is signalled with these rather
// than with a message, because a message from the relay would be a frame the relay wrote — the
// one kind of plaintext this design does not have a place for.
export const CLOSE = {
  replaced: 4000,   // another connection took this role
  peerGone: 4001,   // the other party disconnected
  textFrame: 4003,  // a text frame was sent; only sealed bytes may cross
  tooLarge: 4004,   // a frame over FRAME_LIMIT
  tooBusy: 4005,    // this room asked the relay to carry more than its share
  roomDayDone: 4006,  // this room has spent its day
  relayDayDone: 4007, // the relay has spent the account's day
};

// What one room may push through someone else's Worker. These are not guesses: the computer
// reads a terminal in 16 KiB blocks and an agent's output in blocks of at most 64 KiB, so a
// frame carrying one chunk, JSON and all, has a long way to go before it reaches 256 KiB --
// which is itself a quarter of the message size the runtime would accept. The budget is per
// room, because a room is the only unit this Worker can tell apart.
const FRAME_LIMIT = 256 * 1024;
const BYTE_BURST = 4 * 1024 * 1024;   // bytes a room may send at once
const BYTE_RATE = 1024 * 1024;        // bytes a second it earns back
const FRAME_BURST = 600;              // frames a room may send at once
const FRAME_RATE = 200;               // frames a second it earns back

// The rate above stops a room drowning the relay in any one second. It does nothing about a
// room that stays politely under it all day and still spends the whole account, which is the
// failure that takes the relay down for everybody else.
//
// The Workers Free plan allows 100,000 request units a day, resets them at 00:00 UTC, and
// answers 1027 once they are gone. Incoming WebSocket messages bill at 20:1, while outgoing
// messages and protocol pings are free -- so 100,000 units is about 2,000,000 incoming frames
// a day, shared by every room and by the connections themselves.
//   https://developers.cloudflare.com/workers/platform/limits/            (daily limit, 1027)
//   https://developers.cloudflare.com/durable-objects/platform/pricing/   (the 20:1 ratio)
// We stop at 1,500,000, leaving a quarter of the allowance for the upgrade requests and for
// whatever Cloudflare counts that we have not thought of.
const ACCOUNT_DAY_FRAMES = 1_500_000;
// And one room may have a fiftieth of that, so a single phone cannot finish the day alone. An
// hour of busy terminal output is a few thousand frames, so this is generous for a person and
// firm against a loop.
const ROOM_DAY_FRAMES = 30_000;
const ROOM_DAY_BYTES = 512 * 1024 * 1024;

// A room does not ask permission per frame: it draws a block of allowance, writes that down
// once, and spends the block from memory. One write per thousand frames rather than per frame
// matters, because the free plan's daily allowance for *writes* is far smaller than its
// allowance for frames.
//
// Drawing before spending is also what makes a daily cap survive hibernation. A Durable Object
// hibernates after about ten seconds idle and wakes with empty memory, so a counter held only
// in memory would reset all day long and cap nothing. A block that is already debited cannot be
// won back by hibernating: the most a room gains by vanishing is the loss of what it had left.
const BLOCK_FRAMES = 1_000;
const BLOCK_BYTES = 8 * 1024 * 1024;
const DAY_MS = 86_400_000;
const utcDay = now => Math.floor(now / DAY_MS);

// Exported so the tests assert against the same numbers the Worker enforces, rather than
// against copies of them that could drift apart without anything noticing.
export const LIMITS = Object.freeze({
  FRAME_LIMIT, FRAME_BURST, FRAME_RATE, BYTE_BURST, BYTE_RATE,
  ROOM_DAY_FRAMES, ROOM_DAY_BYTES, ACCOUNT_DAY_FRAMES, BLOCK_FRAMES, BLOCK_BYTES, DAY_MS,
});

// A bucket that fills at `rate` a second and holds `burst`. Nothing here is written to storage:
// the relay stores nothing it carried, and that includes how much of it there was. A room that
// hibernates wakes with a full bucket, which is the right answer for a room that was idle long
// enough to hibernate.
function bucket(burst, rate) {
  let left = burst, when = null;
  return (now, cost) => {
    if (when !== null) left = Math.min(burst, left + ((now - when) / 1000) * rate);
    when = now;
    if (left < cost) return false;
    left -= cost;
    return true;
  };
}

// One object, named once, holding the account's day. It is asked for a block per thousand
// frames rather than per frame, so it costs about a thousandth of what it protects. It holds a
// day number and a count: no room id, nothing about which room spent what, and no part of what
// any frame contained.
export class Ledger {
  constructor(state, env, now = () => Date.now()) {
    this.state = state;
    this.now = now;
  }

  async fetch(request) {
    const want = Number(new URL(request.url).searchParams.get('frames'));
    if (!Number.isInteger(want) || want <= 0) {
      return new Response('{"granted":0}', {status: 400});
    }
    const day = utcDay(this.now());
    const kept = (await this.state.storage.get('day')) || {day: -1, frames: 0};
    const spent = kept.day === day ? kept.frames : 0;
    const granted = Math.max(0, Math.min(want, ACCOUNT_DAY_FRAMES - spent));
    if (granted > 0 || kept.day !== day) {
      await this.state.storage.put('day', {day, frames: spent + granted});
    }
    return new Response(JSON.stringify({granted}), {status: 200});
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const room = /^\/r\/([^/]+)$/.exec(url.pathname);
    if (!room || !ROOM_ID.test(room[1])) return new Response('Not found', {status: 404});
    // Nothing but a WebSocket is served here. There is no GET that returns a room's contents,
    // no long-poll, no fallback transport: one door, and it carries opaque frames.
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', {status: 426});
    if (!ROLES.includes(url.searchParams.get('role'))) return new Response('Unknown role', {status: 400});
    return env.ROOM.get(env.ROOM.idFromName(room[1])).fetch(request);
  },
};

export class Room {
  constructor(state, env, now = () => Date.now()) {
    this.state = state;
    this.env = env;
    this.now = now;
    this.bytes = bucket(BYTE_BURST, BYTE_RATE);
    this.frames = bucket(FRAME_BURST, FRAME_RATE);
    // The block this room has drawn and not yet spent. Memory only, and deliberately so: what
    // is written down is the debited total, never the remainder.
    this.block = {frames: 0, bytes: 0};
    this.stopped = null;
  }

  // Draw another block against this room's day and against the account's. Returns a close code
  // if either is spent, or null if a block was granted.
  async draw() {
    const day = utcDay(this.now());
    const kept = (await this.state.storage.get('day')) || {day: -1, frames: 0, bytes: 0};
    const spent = kept.day === day ? kept : {day, frames: 0, bytes: 0};
    if (spent.frames >= ROOM_DAY_FRAMES || spent.bytes >= ROOM_DAY_BYTES) {
      return CLOSE.roomDayDone;
    }
    const frames = Math.min(BLOCK_FRAMES, ROOM_DAY_FRAMES - spent.frames);
    const bytes = Math.min(BLOCK_BYTES, ROOM_DAY_BYTES - spent.bytes);
    // The account's day is asked second, so a room already over its own never spends a request
    // asking about the account's.
    const ledger = this.env?.LEDGER;
    let granted = frames;
    if (ledger) {
      const answer = await ledger.get(ledger.idFromName('account'))
        .fetch('https://relay.invalid/draw?frames=' + frames);
      granted = (await answer.json()).granted;
      if (granted <= 0) return CLOSE.relayDayDone;
    }
    await this.state.storage.put('day',
      {day, frames: spent.frames + granted, bytes: spent.bytes + bytes});
    this.block = {frames: granted, bytes};
    return null;
  }

  // One room holds at most two sockets, one per role. A third connection does not join: it takes
  // the role it asked for and the previous holder is closed, because whoever knows the room id is
  // the owner, and a computer that restarted must be able to come back to its own room.
  async fetch(request) {
    const role = new URL(request.url).searchParams.get('role');
    for (const existing of this.state.getWebSockets(role)) existing.close(CLOSE.replaced, 'replaced');
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    // Through the Hibernation API, never the raw socket's own accept: this is what lets the
    // object hibernate while a paired phone sits idle. An object that cannot hibernate burns
    // the whole daily duration budget whether anyone is using it or not.
    this.state.acceptWebSocket(server, [role]);
    return new Response(null, {status: 101, webSocket: client});
  }

  // Awaiting storage here does not let frames overtake one another: while a storage operation
  // is in flight the runtime's input gate delivers no further events to this object, so the
  // order frames arrived in is the order they are forwarded in.
  async webSocketMessage(ws, message) {
    // A string arrived, so something upstream is sending readable text. Refuse it rather than
    // forward it: a path that carries plaintext once will carry it again.
    if (typeof message === 'string') return ws.close(CLOSE.textFrame, 'binary frames only');
    // Measured and charged before it is forwarded, so an over-budget frame reaches nobody.
    //
    // It closes rather than drops, and the reason is not the counter. The far end refuses a
    // counter at or below the last one it accepted, so a gap is accepted and a dropped frame
    // would wedge nothing. The reason is that dropping is silent: a typed command or a
    // screenful of output would simply never arrive, with both ends still believing the
    // channel was fine. A close is the opposite of silent -- it names the limit that was
    // reached, and the phone rebuilds from keys and counters it already has.
    const size = message.byteLength;
    if (size > FRAME_LIMIT) return ws.close(CLOSE.tooLarge, 'frame too large');
    const now = this.now();
    // Both buckets are charged, never short-circuited: a half-updated limiter is a limiter
    // whose next answer is wrong.
    const framesLeft = this.frames(now, 1);
    const bytesLeft = this.bytes(now, size);
    if (!framesLeft || !bytesLeft) return ws.close(CLOSE.tooBusy, 'relay busy');

    // The day's allowance, drawn a block at a time.
    if (this.stopped) return ws.close(this.stopped, 'day spent');
    if (this.block.frames < 1 || this.block.bytes < size) {
      const spent = await this.draw();
      if (spent) {
        this.stopped = spent;
        return ws.close(spent, 'day spent');
      }
      // A block too small for this frame on its own would spin: BLOCK_BYTES is larger than
      // FRAME_LIMIT, so this only happens on the last short block of a day.
      if (this.block.bytes < size) {
        this.stopped = CLOSE.roomDayDone;
        return ws.close(CLOSE.roomDayDone, 'day spent');
      }
    }
    this.block.frames -= 1;
    this.block.bytes -= size;

    for (const peer of this.state.getWebSockets(this.peerOf(ws))) peer.send(message);
  }

  webSocketClose(ws) {
    this.partWith(ws);
  }

  webSocketError(ws) {
    this.partWith(ws);
  }

  // A socket with no peer is a socket that can do nothing. Closing it says so, instead of leaving
  // a phone showing a connection it does not have.
  partWith(ws) {
    for (const peer of this.state.getWebSockets(this.peerOf(ws))) peer.close(CLOSE.peerGone, 'peer gone');
  }

  peerOf(ws) {
    return this.state.getTags(ws).includes('host') ? 'phone' : 'host';
  }
}
