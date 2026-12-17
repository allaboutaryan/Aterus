# The Aterus relay

A phone's Home Screen icon points at `https://<worker>/r/<room>`, and that address does not
change when your computer restarts. A Cloudflare quick tunnel hands out a fresh random hostname
every time it starts, which is why the icon used to go dead after a reboot and you had to pair
again.

## What it can and cannot see

The relay forwards frames it never looks inside.

It can see that a room exists, that two parties are connected, how many bytes moved and when.

It cannot see a prompt, a file name, a path, terminal output, or which agent is running. Host and
phone exchange public keys during pairing — the step you already confirm with six digits on your
own computer — and seal every frame between them. The relay carries sealed bytes and refuses any
frame it could read: send it a text frame and it closes the connection rather than forward it.

**The honest weak point.** End-to-end encryption in a web app is only as good as the JavaScript
the browser loads, and a relay is a plausible place to serve that JavaScript from. That is what
the signed app shell is for: the service worker pins a release key and refuses an update that is
not signed by it. The very first load is still trusted blindly. That is trust-on-first-install,
and `SECURITY.md` says so plainly rather than implying more.

## Shape

- **No endpoint creates a room.** A room id is 32 random bytes generated on your computer. The
  room exists when someone who knows the id connects, so there is nothing to provision and
  nothing to enumerate.
- **One door.** `GET /r/<room>` with a WebSocket upgrade and `?role=host` or `?role=phone`.
  Anything else is a 404, a 426 or a 400. There is no long-poll and no fallback transport.
- **Two parties.** One socket per role. A new connection for a role closes the previous holder,
  so a computer that restarted can come back to its own room.
- **Hibernation.** Sockets are accepted with `state.acceptWebSocket`, never `ws.accept()`, and
  the object keeps no timers. An idle paired phone therefore costs almost nothing.

## The free-tier ceiling, stated out loud

Cloudflare's Free plan gives one account 100,000 request-units and 13,000 GB-s of Durable Object
duration per day. Incoming WebSocket messages bill at 20:1 and outgoing messages are free, so the
allowance is roughly **2,000,000 incoming messages a day across every user of the shared relay**,
and about **29 hours of awake object time** — which is why hibernation is not optional.

That is comfortable for a few dozen people using Aterus an hour a day. It is not a launch-scale
relay. When it is exceeded, connections fail; nothing is billed, and the counters reset at
00:00 UTC.

Two answers, both free:

1. **The shared relay**, with the quick tunnel as the fallback the moment it saturates. The
   tunnel stays off until you choose it, as it always has.
2. **Bring your own Worker**: `wrangler deploy` from this folder onto your own free account moves
   the allowance to you. It costs you a Cloudflare account, so it is the power-user path.

## Tests

`node tests/relay.cjs`, part of `npm test`. Fixtures only: no network, no `wrangler`, no
Cloudflare account needed to run them.
