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
the browser loads, and whoever serves that JavaScript can read everything it handles. A release
of the shell is signed and the service worker pins the release key, which detects a shell file
tampered with underneath an unchanged worker. It is **not** protection against the origin
itself: `sw.js` is not covered by the signature it checks, and a browser takes a fresh `sw.js`
from the origin whenever it likes, which no worker can refuse. So the rule none of this changes
is that the page must come from somewhere you control.

**This relay is never that origin.** It serves no part of the app — no `sw.js`, no HTML, no
JavaScript, nothing but sealed WebSocket frames — and `tests/relay.cjs` asserts that every path
in the host's shell list answers 404 here. `SECURITY.md` states both limits plainly, that one
and trust-on-first-install, rather than implying more.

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

And because that allowance is shared, one room is held to a budget: a frame may be at most
**256 KiB**, a room may send **600 frames** or **4 MiB** at once, and it earns that back at
**200 frames** and **1 MiB** a second. The computer reads a terminal in 16 KiB blocks and an
agent's output in blocks of at most 64 KiB, so an ordinary session is nowhere near any of those;
the numbers are there to stop one room spending everybody's day on its own.

Those are per-second limits. They stop a room drowning the relay in any one second and do
nothing about a room that stays politely under them all day and still spends the whole account,
so there is a daily limit too: **30,000 frames** and **512 MiB** per room, and **1,500,000
frames** across every room on the account. Cloudflare's Free plan allows
[100,000 request units a day](https://developers.cloudflare.com/workers/platform/limits/),
resets them at 00:00 UTC and answers `1027` once they are gone; incoming WebSocket messages
[bill at 20:1](https://developers.cloudflare.com/durable-objects/platform/pricing/) while
outgoing messages and protocol pings are free. So the account's real ceiling is about 2,000,000
incoming frames a day, and stopping at 1,500,000 leaves a quarter of it for the connections
themselves.

A room that goes over is closed — 4004 too large, 4005 relay busy, 4006 this room's day, 4007
the account's day — rather than throttled silently. The reason is not the frame counter: the far
end refuses a counter at or below the last one it accepted, so a gap is accepted and a dropped
frame would wedge nothing. The reason is that dropping is silent. A typed command or a screenful
of output would simply never arrive, with both ends still believing the channel was fine.

The daily figure is written down, and that is a real cost worth stating. A Durable Object
hibernates after about ten seconds idle and wakes with empty memory, so a daily count held only
in memory would reset all day and cap nothing. Each room therefore keeps one key — a day number
and two totals — and the account keeps one of the same shape. No room id, no peer, no timestamp,
and no part of anything a frame contained. Allowance is drawn a block at a time and debited
before it is spent, which is also why hibernating cannot win it back: the most a room gains by
vanishing is the loss of whatever it had left.

Two answers, both free:

1. **The shared relay**, with the quick tunnel as the fallback the moment it saturates. The
   tunnel stays off until you choose it, as it always has.
2. **Bring your own Worker**, below: the same allowance on your own free account, shared with
   nobody. It costs you a Cloudflare account, so it is the power-user path.

## Bring your own Worker

Deploying this folder onto your own Cloudflare account moves the daily allowance to you, and no
other user of Aterus can spend it. The account and the Worker are both free.

```sh
npm install -g wrangler
wrangler login
cd relay
wrangler deploy
```

`wrangler deploy` prints the address it published, which looks like
`https://aterus-relay.<your-subdomain>.workers.dev`. Put that in Aterus under **Settings → Your
own relay** and press **Save**.

There is nothing else to configure. The Worker holds no secrets, no API tokens and no
environment variables: a room id is generated on your computer and never issued here, so there
is nothing for this folder to know. `wrangler.toml` declares one Durable Object binding and
nothing else, and `tests/relay.cjs` asserts that it stays that way.

What the host does with that address:

- it stores the **origin** only — the scheme and the hostname, lower-cased, with any path,
  query, fragment, port credentials or trailing slash dropped;
- it refuses anything that is not `https://`, and refuses `localhost`, `127.0.0.1`, `::1` and
  `.local` names, because a phone elsewhere cannot reach those;
- **it starts nothing.** Storing an address is a setting, not a connection. Phone access still
  waits for the one explicit tap it has always waited for;
- clearing the field returns you to the shared relay and the tunnel.

Updating later is the same `wrangler deploy`; the address does not change, so the Home Screen
icon on a paired phone keeps working.

## Tests

`node tests/relay.cjs`, part of `npm test`. Fixtures only: no network, no `wrangler`, no
Cloudflare account needed to run them.
