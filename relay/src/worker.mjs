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
};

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
  constructor(state) {
    this.state = state;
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

  webSocketMessage(ws, message) {
    // A string arrived, so something upstream is sending readable text. Refuse it rather than
    // forward it: a path that carries plaintext once will carry it again.
    if (typeof message === 'string') return ws.close(CLOSE.textFrame, 'binary frames only');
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
