<p align="center">
  <a href="https://aterus.pages.dev">
    <img src="./assets/prod/aterus-black-web-icon-192x192.png" width="80" height="80" alt="Aterus logo" />
  </a>
</p>

<h1 align="center">Aterus</h1>

<p align="center">The open-source control plane for coding agents.</p>

<p align="center"><sub>An unofficial fork based on the <a href="https://github.com/pingdotgg/t3code">T3 Code</a> source code (MIT). Not affiliated with, endorsed by, or maintained by T3 Tools, Inc.</sub></p>

<p align="center">
  <a href="https://aterus.pages.dev/download"><strong>Download</strong></a> ·
  <a href="https://github.com/allaboutaryan/Aterus/releases">iOS</a> ·
  <a href="https://github.com/allaboutaryan/Aterus/releases">Android</a> ·
  <a href="https://aterus-app.pages.dev">Web</a> ·
  <a href="./docs/README.md">Docs</a> ·
  <a href="https://github.com/allaboutaryan/Aterus/discussions">Discussions</a>
</p>

<p align="center">
  <a href="https://aterus.pages.dev">
    <img src="./.github/readme/hero.webp" width="100%" alt="Aterus on desktop with a finished Claude thread, next to the phone app asking to approve a command from Codex" />
  </a>
</p>

Aterus runs the coding agents on your machine and gives them one fast interface. Start a thread at your desk, then approve the next step from your phone.

It works with Claude Code, Codex, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx, GitHub Copilot, and any [ACP](./docs/user/providers-acp.md) agent. If an agent is set up on your computer, Aterus can control it.

## What you get

- **Your subscriptions.** Aterus does not resell tokens. It drives the agents you are already signed in to.
- **Every agent in one place.** Change models in the middle of a thread. Let Claude hand a task to Codex.
- **Desktop, web, and phone.** One server, and every client shows the same threads. There are apps for iOS and Android.
- **Remote ready.** Run agents on any machine. Connect over your local network, Tailscale, or [Aterus Connect](./docs/user/remote-access.md).
- **Git built in.** Each thread can work in its own worktree. Review the diff, then commit, push, and open a pull request with one button.
- **Fast.** Performance is a feature here. We measure it, and we treat a dropped frame as a bug.
- **Open.** Source code is MIT licensed. If you don't like something, fork it under your own branding (see [Trademarks and forks](#trademarks-and-forks)).

## Install

### Desktop app

[Download Aterus](https://aterus.pages.dev/download) for macOS, Windows, or Linux. You can also use a package manager:

| Platform       | Command                                                                  |
| -------------- | ------------------------------------------------------------------------ |
| macOS          | `brew install --cask aterus`                                             |
| Windows        | `winget install Aterus.Aterus` or `scoop install extras/aterus`          |
| Arch Linux     | `yay -S aterus-bin`                                                      |
| Nix            | `nix profile add github:NixOS/nixpkgs/nixos-unstable#aterus`             |
| Debian, Ubuntu | `.deb` from [Releases](https://github.com/allaboutaryan/Aterus/releases) |

If you haven't added the Extras bucket, run `scoop bucket add extras` before installing with Scoop.

### Command line

This installs the `aterus` command. Run `aterus` to start the server and open the web app.

```bash
curl -fsSL https://aterus.pages.dev/install.sh | sh
```

On Windows, in PowerShell:

```powershell
irm https://aterus.pages.dev/install.ps1 | iex
```

To try it once without an install, run `npx aterus@latest`.

### Phone

Get the app from the [App Store](https://github.com/allaboutaryan/Aterus/releases) or [Google Play](https://github.com/allaboutaryan/Aterus/releases). Then follow [remote access](./docs/user/remote-access.md) to connect it to your computer.

### Sign in to an agent

Aterus needs one agent that is installed and signed in. For example, install [Claude Code](https://claude.com/product/claude-code) and run `claude auth login`, or install [Codex CLI](https://developers.openai.com/codex/cli) and run `codex login`.

[Provider setup](./docs/user/install.md#providers) has the steps for each agent. [Install Aterus](./docs/user/install.md) covers nightly builds, AppImage, WSL, and NixOS.

## "Wait, what are you selling me?"

Nothing. We built Aterus because we wanted the best possible development experience with agents. We were inspired by existing solutions like the Codex desktop app, Conductor, Claude Desktop and Cursor Glass, but none met our bar.

We wanted something performant, remote-ready, and truly open. If we ever go the wrong direction, we want you to have everything you need to fork the source code and build the tool that you want, under your own name and branding.

## Documentation

- [Install and first run](./docs/user/install.md)
- [Remote access from a phone or another machine](./docs/user/remote-access.md)
- [Permission modes](./docs/user/permission-modes.md)
- [Source control](./docs/user/source-control.md)
- [Connect outside agents over MCP](./docs/user/outside-agents.md)
- [FAQ](./docs/user/faq.md)

[All docs](./docs/README.md) has the full list.

## Contributing

We have limited review capacity. Small, focused fixes are the most likely to be merged. Features need an approved discussion first.

- Read [CONTRIBUTING.md](./CONTRIBUTING.md) before you report a bug or open a pull request.
- Put feature requests in [Ideas](https://github.com/allaboutaryan/Aterus/discussions/categories/ideas).
- Build from source with the [development runbook](./docs/operations/00_development.md#first-checkout). The [architecture overview](./docs/internals/01_architecture.md) explains how it works.
- Get help in [Discussions](https://github.com/allaboutaryan/Aterus/discussions).

## License

The source code in this repository is licensed under the [MIT License](./LICENSE).

## Trademarks and forks

The MIT license applies **only to the source code**. It does not grant any rights to the **Aterus** name, wordmark, logos or application icons.

Aterus is an unofficial fork based on the [T3 Code](https://github.com/pingdotgg/t3code) source code. It is not affiliated with, endorsed by, or maintained by T3 Tools, Inc., and it uses its own name, icons and domains as their [trademark policy](https://github.com/pingdotgg/t3code/blob/main/TRADEMARK.md) requires.

If you fork or redistribute Aterus, use your own branding and make it clear that your project is unofficial. See [TRADEMARK.md](./TRADEMARK.md).
