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

**The limit, plainly: the first install is trusted blindly.** This is trust-on-first-install. If
the very first shell a device receives has already been tampered with, this pins the attacker's
key and then faithfully protects the attacker's shell. Nothing in the design fixes that, and we
would rather say so than imply a guarantee we do not deliver. What it does deliver is that a
shell which was honest once cannot be quietly replaced later — which is the case that matters
when the address a phone returns to is served by a relay rather than by your own computer.

A build that is never signed keeps working and simply never earns this protection; it pins
nothing, so a device that has only ever seen unsigned shells is no worse off than before.
