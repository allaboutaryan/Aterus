# Security policy

Aterus runs coding agents on your computer and lets paired devices reach them, so security problems matter. Thank you for reporting them privately.

## Reporting a vulnerability

Report it through **GitHub private vulnerability reporting**:

1. Open [Report a vulnerability](https://github.com/allaboutaryan/Aterus/security/advisories/new) on the Aterus repository (or **Security → Report a vulnerability**).
2. Describe the problem, the version or commit, your system, and the steps to reproduce it.
3. Say what an attacker could do with it, and anything you know about a fix.

Please **do not** open a public issue, pull request or discussion for a security problem until a fix is released.

Never include real owner links, pairing codes, device cookies, agent credentials or private project content in a report. Use made-up values in examples.

## What happens next

You will get a reply in the private advisory. We will confirm the problem, agree on a fix and a release, and credit you in the advisory if you would like.

## Supported versions

Aterus is in development. Security fixes go into the latest release and the `main` branch only.

| Version | Supported |
| --- | --- |
| Latest release (currently 0.3.x) and `main` | Yes |
| Older releases | No |

## Scope

In scope:

- The Aterus host (`host/`): the local server, pairing, device sign-in, file access, agent sessions and the phone connection.
- The browser app the host serves (`host/public/`).
- The public website and its server (`dist/`, `backend/server.cjs`).
- The release downloads and how they are built (`host/release.py`, `host/desktop.spec`).

Out of scope:

- Problems in the coding agents themselves (Claude Code, Codex, Gemini, OpenCode, Kiro, Pi) or in cloudflared. Report those to their own projects.
- Attacks that need someone who already controls your computer or your unlocked, paired phone.
- Denial of service against the free public website.

## Testing safely

Test only against an Aterus host you run yourself. Do not test against other people's computers or phone addresses, and do not run destructive commands through an agent while testing.

## How Aterus protects your work

See the [security page](https://aterus.onrender.com/security.html) for a plain-language summary of the protections.

## The signed app shell, and the limit of it

When a phone reaches your computer through the relay, the relay is a plausible place for the
page's JavaScript to come from — and whoever serves that JavaScript can read everything it
handles, however well the frames themselves are encrypted. End-to-end encryption done in a web
page is only ever as good as the page.

So a release of the shell is signed. `host/public/shell.json` lists every file in the shell with
its SHA-256, `host/public/shell-signature.txt` is an ECDSA P-256 signature over exactly those
bytes, and the service worker checks both before it will install anything. The first time it
installs a signed shell it writes that public key down. After that:

- an update that carries no signature does not install;
- an update signed by a different key does not install;
- an update whose files do not match the signed list does not install;
- in each case the shell already on the device keeps running, rather than being replaced by one
  that could not be checked.

There are two limits, and the second one decides where you are allowed to put this page.

**First: the first install is trusted blindly.** This is trust-on-first-install. If the very
first shell a device receives has already been tampered with, this pins the attacker's key and
then faithfully protects the attacker's shell. Nothing in the design fixes that.

**Second: this does not protect you against whoever serves the origin.** The service worker is
not covered by the signature it checks — it is the thing doing the checking — and a browser
fetches a new `sw.js` from the origin whenever it likes. A worker cannot veto its own
replacement. So anyone who can serve the origin can ship a `sw.js` with the check taken out, and
from then on the device installs whatever they send.

So the honest description of what the signature buys is narrower than it first looks: **it
detects tampering with the shell files underneath an unchanged worker** — a file swapped behind
an honest worker's back, or an update whose contents do not match the signed list. That is worth
having. It is not origin integrity, and no amount of signing inside the page can be.

Which leaves the rule about where the page comes from exactly as strict as it was before any of
this existed: **the shell must be served by something you control, and never by a third party.**
Today that something is your own computer.

Two consequences we would rather state than leave for you to discover:

- A Cloudflare quick tunnel terminates TLS at Cloudflare's edge and proxies the plain HTTP on to
  your computer. So while a tunnel hostname is in use, Cloudflare is in precisely the position
  described above. The tunnel is off until you turn it on, and this is part of what you are
  turning on.
- The relay is **not** another instance of that problem, because it is not in that position at
  all: it serves no part of the app — no `sw.js`, no HTML, no JavaScript, only sealed WebSocket
  frames — and `tests/relay.cjs` asserts that it answers a request for `sw.js`, or for any other
  file in the shell, with a 404.

A build that is never signed keeps working and simply never earns this protection; it pins
nothing, so a device that has only ever seen unsigned shells is no worse off than before.
