# Batch 3 design: a fixed home for the phone app, and an end-to-end-encrypted relay

Status: **design only**. No code. Written 10 December 2026 after Batch 2 (Phases 11–15).
Sources were fetched on that date; anything not confirmed is marked UNVERIFIED.

Batch 3 starts with **Phase 16, the workspace picker** (queued earlier, below). It comes before the connection work, because the connection work changes which folders a phone may reach.

## 1. The problem

Today a phone reaches the Mac through a Cloudflare quick tunnel (`*.trycloudflare.com`). That hostname is new every time the tunnel starts.

**Quick tunnels:**
- A new hostname every time; the URL stops working when the process stops.
- At most 200 requests in flight.
- No Server-Sent Events.
- No uptime promise; meant for testing.
- Source: [developers.cloudflare.com/.../trycloudflare](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/).

On iPhone, the Home Screen app is bound to its origin, and so is everything it keeps:
- The service worker must be same-origin with the page ([MDN: register](https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerContainer/register)).
- The push subscription belongs to that service worker's registration ([MDN: PushManager](https://developer.mozilla.org/en-US/docs/Web/API/PushManager)). Push on iOS is available only to Home Screen apps ([WebKit, Web Push for web apps](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)).
- Storage is kept and evicted per origin. A Home Screen app's own data is exempt from Safari's 7-day removal ([WebKit storage policy](https://webkit.org/blog/14403/updates-to-storage-policy/), [tracking prevention](https://webkit.org/tracking-prevention/)).

So each new tunnel hostname costs the person the following:
- the sign-in;
- the settings;
- the push subscription (Phase 13);
- the installed icon, which keeps pointing at the old, dead address.

Apple does not document what an installed app does when the address changes (UNVERIFIED). The rules above mean it starts empty at the new address.

Cookies cannot simply be shared across addresses either:
- Every tunnel, `workers.dev`, `pages.dev`, `ts.net` and `ngrok-free.app` host is its own site on the [Public Suffix List](https://publicsuffix.org/list/public_suffix_list.dat).
- Safari blocks all third-party cookies ([tracking prevention](https://webkit.org/tracking-prevention/)).

**Goal:**
- The phone app lives at one address that never changes.
- The Mac needs no fixed public hostname of its own.
- Whatever carries the traffic in between sees only ciphertext.
- It costs the person nothing.

## 2. Options considered (zero cost is a hard rule)

| Option | Fixed address | End-to-end | Needs an iPhone app | Cost | Main limit | Verdict |
|---|---|---|---|---|---|---|
| Quick tunnel only (today) | No | Possible (app layer) | No | $0 | New address each run; no SSE | Keep as a fallback |
| **Your own Cloudflare Worker: it serves the app and relays traffic (Durable Object)** | **Yes** (`<name>.<you>.workers.dev`) | **Yes** (the relay sees ciphertext) | No | $0 on the free plan | 100,000 requests a day; see §4 | **Recommended** |
| A shared relay run by the Aterus project | Yes | Yes | No | $0 to people, but one free quota for everyone | 100,000 requests a day **in total** | Rejected: one busy user would block all of them, and Aterus would run a service |
| Static app (GitHub Pages / Cloudflare Pages) + quick tunnel for data | App: yes. Data: no | Yes | No | $0 | The app must find the Mac's new address after each restart (needs a rendezvous anyway). No SSE | Folded into the recommended option |
| Tailscale Funnel | Yes (`<machine>.<tailnet>.ts.net`) | Yes: TLS ends on the Mac | No | $0 for personal, non-commercial use | Beta. Bandwidth limits not published. On macOS it needs the open-source CLI build plus tailnet settings ([kb/1223](https://tailscale.com/kb/1223/funnel), [pricing](https://tailscale.com/pricing)) | **Documented alternative** for people who already use Tailscale |
| Tailscale Serve | Yes | Yes | **Yes** (UNVERIFIED that it is required) | $0 | Only inside the tailnet ([kb/1312](https://tailscale.com/kb/1312/serve)) | Documented, not built |
| ngrok free dev domain | Yes | Yes | No | $0 at first; usage beyond the free plan is billed | 20,000 HTTP requests and 1 GB a month. Browsers get a warning page ([free plan limits](https://ngrok.com/docs/pricing-limits/free-plan-limits), [pricing](https://ngrok.com/pricing)) | **REJECTED-COST**: an active day of terminal polling can exceed the monthly free requests |
| Cloudflare named tunnel | Yes | Yes | No | Needs a domain on Cloudflare (bought) ([routing](https://developers.cloudflare.com/tunnel/routing/)) | — | **REJECTED-COST** |
| Render static site | Yes | — | No | Bandwidth above the allowance is billed ([render.com/docs/static-sites](https://render.com/docs/static-sites)) | — | **REJECTED-COST** risk |

GitHub Pages cannot set response headers, so a CSP would have to be a `<meta>` tag ([discussion](https://github.com/orgs/community/discussions/54257)). Its terms also exclude sites that handle sensitive transactions such as passwords ([limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)). Not suitable.

Cloudflare Pages can set real headers with a `_headers` file ([headers](https://developers.cloudflare.com/pages/configuration/headers/)), but a Worker can do the same and also carry the relay.

## 3. Recommended design

```
iPhone (Home Screen app)                    Your Cloudflare account (free)               Your Mac
https://aterus.<you>.workers.dev   ── TLS ──▶  Worker: serves the app shell      ◀── TLS ── Aterus host
  pairing keys in IndexedDB                    Durable Object: one room per Mac            outbound WebSocket,
  Noise-style session (WebCrypto)  ══════ end-to-end encrypted frames ═════════════════▶  no inbound port
```

1. **Your own relay, set up once from the Mac.**
   - In Settings, "Set up a fixed address" walks the person through creating a free Cloudflare account. It then deploys a small Worker with a Durable Object from a template Aterus ships, using a Cloudflare API token the person creates for this one purpose.
   - The token is used once and never stored. No card should be needed for the free plan (UNVERIFIED: confirm while building).
   - The tunnel rule stays: nothing starts until the person asks.
2. **The Worker serves the phone app.**
   - It serves the same public shell the host serves today: HTML, CSS, JS, icons and the service worker.
   - Each file's SHA-256 matches the host's `SHELL` digest, so the Mac can confirm the deployed copy is the one it shipped.
   - The headers are the same: CSP, frame-ancestors, no inline scripts, no remote assets.
3. **The Mac dials out.**
   - The host keeps one outbound WebSocket to its Durable Object "room". That needs no inbound port and no tunnel.
   - The room only pairs connections and forwards opaque frames. It stores nothing except, while connected, which sockets belong to which room.
4. **End-to-end encryption above TLS**, so neither Cloudflare nor anyone with the Worker's logs can read traffic:
   - **Pairing.** The QR code (Phase 8 flow, the 6-digit approval kept) gains the Mac's static P-256 public key and a one-use secret. The phone makes its own key pair and keeps it in the app's IndexedDB, as a non-extractable WebCrypto key.
     - No PAKE: WebCrypto has none, and CPace is still a draft ([draft-irtf-cfrg-cpace](https://datatracker.ietf.org/doc/draft-irtf-cfrg-cpace/)).
   - **Each connection.** A Noise-style handshake in which the phone already knows the Mac's key (the NK pattern; UNVERIFIED in the spec text, checked before building against [noiseprotocol.org](https://noiseprotocol.org/noise.html)). It is extended with the phone's static key, so the Mac knows which paired device it is (the KK idea). It uses only:
     - WebCrypto ECDH P-256, HKDF and AES-GCM, which Safari has supported for years (MDN compatibility data);
     - X25519 only after a runtime check, because the iOS version is UNVERIFIED.
   - **Frames.** AES-GCM with a counter nonce per direction, keys renewed every 2³² frames or every hour, and frames with a reused or out-of-order counter refused.
   - **Inside the tunnel, the existing API unchanged.** Each frame is one request/response, or one output chunk. The host's routes, access checks and stable codes stay exactly as they are; only the transport changes.
5. **Push keeps working.**
   - The service worker and push subscription now live at the fixed address, so they survive Mac restarts.
   - The Phase 13 origin check on push allows that address.
6. **Moving existing phones.**
   - A phone paired over the quick tunnel sees "Your computer has a fixed address now. Add it to your Home Screen again." with the new address.
   - It pairs again: keys are never copied between origins.
   - The quick tunnel stays available as a fallback.

## 4. Free-plan limits and what they mean

- **Workers Free:** 100,000 requests a day (error 1027 after that), 10 ms CPU per request (waiting on the network does not count), 128 MB memory ([Workers limits](https://developers.cloudflare.com/workers/platform/limits/)).
- **Durable Objects on Free:** SQLite-backed only. 100,000 requests a day and 13,000 GB-s a day. Over the limit, calls fail; they are not billed.
  - With WebSocket hibernation, 20 incoming messages count as one request, outgoing messages are free, and a hibernated object accrues no duration ([pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)).
  - An incoming message can be up to 32 MiB ([limits](https://developers.cloudflare.com/durable-objects/platform/limits/)).
- **What one person uses.** A day of steady use is about 10,000 terminal frames each way, a few thousand requests and the app shell loads. In request terms that is 10,000 ÷ 20 + a few thousand, well under 100,000.
  - Aterus batches output frames (at most 4 a second while output flows) to keep it so.
  - The host counts frames and warns at 80 % of the daily quota.
  - When the relay refuses, the phone says so in fixed text and suggests the quick tunnel.

## 5. Threat model

| Threat | Prevention |
|---|---|
| Cloudflare or anyone reading Worker logs | Frames are encrypted end to end; the Worker sees sizes and timing only |
| A different Mac or phone joins the room | The room id is random; the handshake fails without the right static keys; the Mac still checks the paired-device list and expiry (R3) |
| Replay or reordering | Per-direction counters; reused counters refused; new keys each connection |
| **The relay serves changed app code** (the main weakness of any web app with end-to-end encryption: whoever serves the page can change it) | It is the person's own Cloudflare account, not a shared one. The host checks the deployed files against its own digests at setup and every hour, and refuses to talk to a room whose shell differs. A changed shell can still run before that check catches it, so this is stated plainly in Settings. Tailscale Funnel (TLS ends on the Mac) is offered for people who want no third party in the path |
| A stolen phone | Revoke on the Mac (Phase 8) deletes the device key; its handshakes fail at once |
| A lost Cloudflare token | Used once at setup and never stored; the person can revoke it in Cloudflare |
| Quota exhaustion (accident or abuse) | Only paired devices complete a handshake; the room drops unauthenticated sockets after 5 seconds; usage warnings |
| Older phones | The quick tunnel stays as a fallback |

## 6. Phase plan for Batch 3

| Phase | What | Notes |
|---|---|---|
| **16** | **Workspace picker** (queued) | See below. First, before any connection work |
| 17 | Encrypted transport inside today's quick tunnel | Pairing with key exchange, the handshake and framing on the host and in the app. It works through the current tunnel first, so it can be tested without any new service. Test vectors are shared between the Python host and the browser |
| 18 | Your own relay | Worker and Durable Object template, guided setup from Settings, shell digest checks, outbound WebSocket from the host, quotas and warnings |
| 19 | Moving phones and push | The re-add flow, the push origin at the fixed address, the fallback switch |
| 20 | Tailscale Funnel guide and polish | A documented "bring your own fixed address" path. No Tailscale code beyond detecting the address |

### Phase 16: workspace picker (queued, as you described it)

**Workspaces screen (owner only, on the Mac):**
- Add folders with the native folder picker. Keep a recent list and a pinned list, and allow removing folders.
- Refuse the home folder itself, `/`, system folders, hidden folders, and links that point outside.

**New session (Mac and phone):**
- An interactive picker with recent and pinned project cards, plus search. Phones see folder names only, never full paths.
- Each session stores its own workspace. Every file and folder API is bounded to that session's workspace, keeping the fd-based checks that never follow links.

**Top bar:**
- It shows the current project; tap it to switch.
- Live sessions keep their own folder.

**Phones:** they choose only from the owner's allowed list. They never add folders or browse outside it.

## 7. Decisions (made 2026-12-10)

- **C1. Where the relay runs:** your own free Cloudflare account, with a Worker and a Durable Object. Tailscale Funnel stays an optional alternative, documented in Phase 20.
- **C2. The relay serves the app code:** accepted, with a stronger check than first proposed.
  - The Mac signs each app build with a key that never leaves it.
  - The service worker refuses any app update that is not signed by that key. The public key is pinned at pairing, together with the relay key.
  - The hourly digest check stays as a second line.
  - The setup guide requires two-factor sign-in on the Cloudflare account, and says why: whoever controls that account can change what the relay serves.
- **C3. The quick tunnel:** kept as a fallback, off by default, turned on only by the owner.
- **C4. Key agreement:** P-256 everywhere (WebCrypto and the Python `cryptography` package), one code path.
