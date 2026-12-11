<!-- Modified from herdr 0.9.5 (Apache-2.0) for Aterus. See /NOTICE. -->
# Aterus runtime

The terminal and session engine behind Aterus: a background server that owns
the terminals your coding agents run in, plus a thin client that attaches to
it and a socket API that agents drive.

This directory is a **fork of [herdr](https://github.com/herdrdev) 0.9.5**,
which is Apache-2.0. See [LICENSE](LICENSE) for the licence and
[`../THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md) for what else ships
here. Files changed from upstream carry a note saying so, as Apache-2.0
section 4(b) requires. The rest of Aterus is MIT OR Apache-2.0; **this
directory is Apache-2.0 only.**

## What it does

- **A background server.** Terminals keep running when the client closes or an
  SSH connection drops. Reattaching picks up where you left off.
- **Agent states.** A pane is `idle`, `working`, `blocked`, `done` or
  `unknown`. State comes from the agent's own OSC 7501 report when it sends
  one, from installed integration hooks, or from screen-matching rules
  compiled into the binary.
- **Workspaces, tabs and panes**, tiled by a BSP split tree, saved and
  restored across a server restart.
- **A CLI and a newline-delimited JSON socket API** — the surface agents use to
  open panes, read output, send keys and wait on another agent. The schema is
  in [`docs/api/aterus-api.schema.json`](docs/api/aterus-api.schema.json).
- **Several machines**, over SSH only.

## What was removed from upstream

- **The self-updater.** `aterus update` no longer downloads or installs
  anything; nothing swaps the running binary.
- **Every background check.** Upstream polled its vendor for a new version
  every 30 minutes and for agent-detection rules on a second timer. Both are
  off in the production policy and both config defaults are `false`.
- **All outbound HTTP.** Upstream funnelled every request through one `curl`
  helper; that helper now names a program that does not exist, so there is a
  single place where this is enforced
  ([`src/noninteractive_process.rs`](src/noninteractive_process.rs)).
- **Upstream's brand and endpoints** — name, logo, screenshots, marketing
  site, installers, release manifests and CI.
- **Two bundled MP3 alert sounds**, which shipped with no stated licence or
  provenance. A sound plays only if you point your config at a file.

## Building

Forked runtime code is built and tested **only in a container**, never on a
developer's machine:

```
docker build -f runtime/Dockerfile.build -t aterus-runtime-build runtime
docker run --rm --network none aterus-runtime-build cargo test --locked
```

To watch a session outlive its client, and the agent states with it:

```
docker run --rm --network none aterus-runtime-build \
  bash scripts/smoke_session_survives_client.sh
```

It starts a headless server, puts long-running work in a pane, attaches a real
client over a pty and kills it, then checks the work is still running and
`agent.list` still answers. Everything happens under a throwaway
`XDG_CONFIG_HOME`, so it cannot touch a real session.

A from-scratch build needs Rust (pinned in
[`rust-toolchain.toml`](rust-toolchain.toml)) and Zig 0.16, which compiles the
vendored `libghostty-vt` terminal engine. Both are installed by the
Dockerfile.

## Status

Early. The runtime builds and its own test suite runs; wiring it to the Aterus
phone layer comes in later changes. The plan for that is in
`.artifacts/research/herdr-fork-plan.md`.
