# Install Aterus

Aterus runs coding agents on your computer (or server) and lets you control them from the desktop app, web app, or mobile app. Install Aterus on the machine where your agents will run first.

## Requirements

You need at least one installed, authenticated coding agent (provider) before starting a thread. You can launch Aterus first and set up providers from the [Welcome page](./welcome-page.md) or **Settings → Providers**.

## Command line

Install the `aterus` command to `~/.local/bin`:

```bash
# macOS / Linux
curl -fsSL https://aterus.pages.dev/install.sh | sh
```

```powershell
# Windows (PowerShell)
irm https://aterus.pages.dev/install.ps1 | iex
```

Set `ATERUS_CHANNEL=nightly` for nightly builds or `ATERUS_VERSION=<ver>` to pin a version. To try once without installing, run `npx aterus@latest` (requires Node.js; always runs the latest stable release).

| Task                          | Command                                                                     |
| ----------------------------- | --------------------------------------------------------------------------- |
| Start server and open web app | `aterus` (or `aterus ./my-project`)                                         |
| Start server without browser  | `aterus serve`                                                              |
| Set up remote access          | `aterus up` ([Remote access](./remote-access.md))                           |
| Run in the background         | `aterus service install` ([Background service](./background-service.md))    |
| Update                        | `aterus update`                                                             |
| Reclaim database space        | `aterus doctor` ([Details](./background-service.md#reclaim-database-space)) |
| Uninstall                     | `aterus uninstall`                                                          |

If `aterus` reports a server is already running, connect with `aterus pair` or pass a separate `--base-dir`. Run `aterus --help` for all commands.

### Intel Macs

There is no standalone `aterus` binary for Intel Macs—use the desktop app, or build a server from source with `vp` ([development runbook](https://github.com/allaboutaryan/Aterus/blob/main/docs/operations/00_development.md#first-checkout)):

```bash
git clone https://github.com/allaboutaryan/Aterus
cd aterus && vp i && vp run build:desktop
node apps/server/dist/bin.mjs
```

## Desktop app

Choose your installer on the [download page](https://aterus.pages.dev/download) or install via a package manager:

| Platform                | Command                                                         |
| ----------------------- | --------------------------------------------------------------- |
| macOS                   | `brew install --cask aterus`                                    |
| Windows                 | `winget install Aterus.Aterus` or `scoop install extras/aterus` |
| Debian / Ubuntu         | `sudo apt install ./Aterus-*.deb`                               |
| Arch Linux              | `yay -S aterus-bin` (or `yay -S aterus-nightly-bin`)            |
| Nix (flakes, Nix 2.30+) | `nix profile add github:NixOS/nixpkgs/nixos-unstable#aterus`    |

If you haven't added the Extras bucket, run `scoop bucket add extras` before installing with Scoop.

- **Ubuntu and Debian**: Install the `.deb` package. Aterus asks for your password when it installs an update.
- **Linux AppImage**: Make the file executable and run it directly (`chmod +x ./Aterus-*.AppImage && ./Aterus-*.AppImage`). Extracted copies cannot update themselves. If you already extracted the app, point your shortcut to the original AppImage. On Ubuntu or Debian, you can also install the `.deb` and use its launcher.
- **Arch Linux**: Update AUR packages with your AUR helper (`yay -Syu`).
- **NixOS / Home Manager**: Add `pkgs.aterus` to `environment.systemPackages` or `home.packages` (`aterus-desktop` launches the app; `aterus` is included). Update via Nix rather than the in-app updater.

### The `aterus` command

The desktop app bundles `aterus` and sets it up on first launch (manage anytime under **Settings → About → aterus command**). Use **Add to PATH** if needed, then open a new terminal.

- **Open a folder in the running desktop app**: Run `aterus app` (or `aterus app ../my-project`) from a terminal, or drag folders from your file manager onto the desktop sidebar.

### Windows Subsystem for Linux

Select a WSL distro in **Settings → Sharing & access** to run agents and projects inside WSL (install provider CLIs inside that distro). Aterus manages its own server runtime inside WSL automatically. With **WSL only** on, the `aterus` command installs inside that distro, where it uses the same server and data as the app.

## Mobile app

Install from the [App Store](https://github.com/allaboutaryan/Aterus/releases) or [Google Play](https://github.com/allaboutaryan/Aterus/releases) (QR codes are also in **Settings → About → Mobile app**). The mobile app connects to a server on another machine via [remote access](./remote-access.md).

- Store builds work with both Stable and Nightly servers. Optional Android beta APKs are under [Android beta releases](https://github.com/allaboutaryan/Aterus/releases?q=android-beta-).
- If the mobile app crashes on launch, open **Settings → Diagnostics** on the next launch to copy recent startup crash reports.

## Providers

Open **Settings → Providers**, select the environment, and enable the providers you use. Installation and sign-in always happen on the **environment's machine**. The mobile app lists each account once for all your environments: tap one, then an environment, to turn it on, sign in, or change its settings and environment variables. **Add provider** adds another account or provider to the environments you choose. If Codex, Claude or Antigravity is missing on an environment, you can install it there as you sign in. The same page updates a provider that is behind, or shows the command to run when Aterus can't update that installation.

| Provider           | Install and authenticate                                                                                                                | Guide                                     |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| **Codex**          | **Set up** on the Welcome page installs [Codex CLI](https://developers.openai.com/codex/cli) and signs in, or run `codex login`.        | [Codex](./providers-codex.md)             |
| **Claude**         | **Set up** on the Welcome page installs [Claude Code](https://claude.com/product/claude-code) and signs in, or run `claude auth login`. | [Claude](./providers-claude.md)           |
| **Grok Build**     | Enable Grok Build and sign in in Settings, or set `CURSOR_API_KEY`.                                                                     | [Grok Build](./providers-grok.md)         |
| **Antigravity**    | **Set up** on the Welcome page installs Google's CLI (or the managed runtime) and signs in with Google.                                 | [Antigravity](./providers-antigravity.md) |
| **OpenCode**       | Install [OpenCode](https://opencode.ai) and run `opencode auth login`.                                                                  | [OpenCode](./providers-opencode.md)       |
| **Kiro**           | Install [Kiro CLI](https://kiro.dev/docs/cli/) and run `kiro-cli login`.                                                                | [Kiro](./providers-kiro.md)               |
| **Pi**             | Install [Pi](./providers-pi.md) (Node.js 22.19+) and run `pi` → `/login`.                                                               | [Pi](./providers-pi.md)                   |
| **Muse Code**      | Install [Muse Code](https://dev.meta.ai/docs/muse-code) and run `muse login`.                                                           | [Muse Code](./providers-muse.md)          |
| **fx**             | Install [fx](https://fx.sh) and run `fx login`.                                                                                         | [fx](./providers-fx.md)                   |
| **GitHub Copilot** | Install the [Copilot CLI](./providers-copilot.md) (`npm install -g @github/copilot`), then sign in from the Welcome page or Settings.   | [GitHub Copilot](./providers-copilot.md)  |
| **ACP Registry**   | Add other agents in **Settings → Providers → Add provider → More agents**.                                                              | [ACP](./providers-acp.md)                 |

- **Command**: If a CLI isn't on the server's `PATH` (common with version managers), set **Command** in the provider's settings.
- **Updates**: Select an outdated provider and click **Update** (supports Homebrew, mise `latest`, npm/pnpm/Yarn/Bun/Volta/Vite+, or the CLI's own updater; update Nix, Chocolatey, or pinned mise installs manually).
- **Multiple instances**: Add extra provider instances for separate accounts, API keys, or custom endpoints (mark secret env vars as sensitive).

### Provider check timeouts

If a working CLI times out during Aterus's readiness check, increase its probe deadline (in milliseconds) in the server's environment (or systemd override / `service.env`) and restart:

```bash
ATERUS_CODEX_PROBE_TIMEOUT_MS=60000 ATERUS_CLAUDE_PROBE_TIMEOUT_MS=60000 aterus serve
```

| Provider     | Environment variable                   |
| ------------ | -------------------------------------- |
| Codex        | `ATERUS_CODEX_PROBE_TIMEOUT_MS`        |
| Claude       | `ATERUS_CLAUDE_PROBE_TIMEOUT_MS`       |
| Grok Build   | `ATERUS_CURSOR_PROBE_TIMEOUT_MS`       |
| Antigravity  | `ATERUS_ANTIGRAVITY_PROBE_TIMEOUT_MS`  |
| Kiro         | `ATERUS_KIRO_PROBE_TIMEOUT_MS`         |
| fx           | `ATERUS_FX_PROBE_TIMEOUT_MS`           |
| Pi           | `ATERUS_PI_PROBE_TIMEOUT_MS`           |
| Muse Code    | `ATERUS_MUSE_PROBE_TIMEOUT_MS`         |
| OpenCode     | `ATERUS_OPENCODE_PROBE_TIMEOUT_MS`     |
| ACP Registry | `ATERUS_ACP_REGISTRY_PROBE_TIMEOUT_MS` |

## Next steps

- [User guide index](./README.md): overview of how Aterus works.
- [Working with threads](./thread-sidebar.md): start tasks and organize parallel work.
- [Permission modes](./permission-modes.md): control when agents ask before acting.
- [Remote access](./remote-access.md): connect from another device.
- [Updating Aterus](./updating.md): keep apps, servers, and providers up to date.
