<div align="center">

<h1 align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/wordmark-dark.svg">
  <img src="docs/media/wordmark-light.svg" alt="Aterus" width="170" height="37">
</picture>
</h1>

**Run coding agents on your own computer. Answer them from your phone.**

Claude Code · Codex · Gemini CLI · OpenCode · Kiro · Pi

[Website](https://aterus.pages.dev/) · [Install](#install) · [How it works](#how-it-works) · [Security](#security-and-privacy) · [Usage guide](docs/USAGE.md) · [iPhone check](docs/IPHONE-CHECKLIST.md) · [Changelog](CHANGELOG.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/hero-dark.webp">
  <img src="docs/media/hero-light.webp" alt="On a Mac, the Aterus sessions list shows Fix cart rounding marked Needs you and two more sessions running. Beside it an iPhone shows that same session: Codex has read three files, made the fix, and asks to run npm test, with Yes, Yes don’t ask again and No waiting under the question." width="880">
</picture>

<sub>One computer, one phone, one session. A demo project and a stand-in agent, captured by the Aterus test harness.</sub>

</div>

> **Development build (v0.3.1).** That is the latest release, and what the download gives you; `host/VERSION` is what is being built next. The Mac app is not yet notarized by Apple. On Windows, use WSL (native Windows is experimental), and Linux runs from source. See [what is verified](host/VALIDATION.md).

## Why Aterus

Coding agents work for minutes at a time, then stop to ask: may I run this command, edit this file, use this tool? If you are away from your desk, the work waits.

Aterus is a small app on the computer where your projects live. It runs the agents you already use, in a real terminal inside folders you choose, and lets a paired phone follow along. When an agent asks something, the session is marked **Needs you**, your phone can get an alert, and you answer from wherever you are.

- **Your computer does the work.** Agents run where your code, tools and sign-ins already are. Aterus never sends your code anywhere; each agent talks only to its own provider, as it would in a normal terminal.
- **Any agent, one place.** Six terminal agents, side by side, with the same controls.
- **No account, no subscription.** Aterus is free and open source. You need an account only with each agent you use.

## Features

- **Live sessions in your browser.** Each agent runs in a real terminal. Read its output live, type into it, or use the message box.
- **A phone app that fits a phone.** Add Aterus to your Home Screen. Sessions open full screen with a one-row header, a two-row key bar (Esc, Tab, arrows, y/n, Ctrl+C and more), adjustable text size and copy as text.
- **Needs you.** The approval questions of Codex, Gemini CLI and OpenCode are recognised in their output. With **question signals** turned on, Codex, Gemini CLI and Claude Code tell Aterus the moment they ask. Waiting sessions sort to the top.
- **Push alerts** to a paired phone when a session needs you (the Mac app, or a source install with `host/requirements-push.txt`). By default an alert says only "A session needs you", and the question itself is never sent.
- **Workspaces.** Choose the folders agents may use. Every device picks its project from the top bar. Phones see project names, never full paths.
- **Continue laptop sessions.** Pick up an earlier Claude Code, Codex, Pi, OpenCode, Kiro or Gemini CLI session in the same folder, or continue a copy.
- **Hand off between agents** with a small portable context: the goal, the state and the next steps, which you review before it is saved.
- **+ File** inserts a project file's path at the cursor, from a browser or search that never lists key-like files.
- **Paired devices you control.** Each phone is approved with a 6-digit code typed on the computer, and can be revoked at any time.

## Quick start

1. **Install Aterus.** On a Mac with Apple Silicon, [download the app](https://github.com/allaboutaryan/Aterus/releases/download/v0.3.1/Aterus-mac-arm64.zip), move it to Applications and open it (see [Mac](#mac-apple-silicon) for the first-launch step). On Linux or WSL:

   ```bash
   git clone https://github.com/allaboutaryan/Aterus.git
   cd Aterus/host
   python3 aterus.py --workspace /path/to/your/project
   ```

2. **Start a session.** Open the private address Aterus prints, on the same computer. Choose **＋ New session**, pick an agent and a folder, and start. Agents you have not installed yet show their official install command.
3. **Pair your phone.** Open **Devices**, choose **Enable phone access**, scan the QR code and type the 6-digit code your phone shows into the computer. Then add Aterus to your Home Screen.

## Screenshots

<table>
<tr>
<td width="33%"><picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/phone-sessions-dark.webp">
  <img src="docs/media/phone-sessions-light.webp" alt="Sessions on a phone: Fix cart rounding needs you; two other sessions are running." width="260">
</picture></td>
<td width="33%"><picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/phone-question-dark.webp">
  <img src="docs/media/phone-question-light.webp" alt="A Codex session on a phone asks to run npm test, with the message box and key bar below." width="260">
</picture></td>
<td width="33%"><picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/phone-done-dark.webp">
  <img src="docs/media/phone-done-light.webp" alt="After the answer, the tests pass and the agent reports the fix." width="260">
</picture></td>
</tr>
</table>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/mac-sessions-dark.webp">
  <img src="docs/media/mac-sessions-light.webp" alt="Sessions on a Mac: the sidebar, the project switcher, one session that needs you and two running." width="900">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/mac-session-dark.webp">
  <img src="docs/media/mac-session-light.webp" alt="A session on a Mac: the terminal, the message box and the key bar." width="900">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/phone-flow-dark.gif">
  <img src="docs/media/phone-flow-light.gif" alt="On a phone, a session marked Needs you opens to the agent asking to run npm test; the answer is typed and sent, the tests pass, and the question is gone from the screen." width="300">
</picture>

<sub>Light or dark follows your GitHub theme. All screenshots use made-up projects and a stand-in agent.</sub>

## Supported agents

If Aterus shows an agent as **Not installed**, install it on the same computer with its official command, then sign in from Aterus. These commands come from each agent's official install page (checked 2026-12-09). Aterus shows the same guidance in the app.

| Agent | Install | Official install page | Note |
| --- | --- | --- | --- |
| Claude Code | `brew install --cask claude-code`<br>`npm install -g @anthropic-ai/claude-code` | [code.claude.com/docs/en/setup](https://code.claude.com/docs/en/setup) |  |
| Codex | `npm install -g @openai/codex`<br>`brew install --cask codex` | [github.com/openai/codex](https://github.com/openai/codex) |  |
| Gemini | `npm install -g @google/gemini-cli`<br>`brew install gemini-cli` | [geminicli.com/docs/get-started/installation](https://geminicli.com/docs/get-started/installation/) | Google stopped serving Gemini CLI to Google AI Pro and Ultra users, and to people using Gemini Code Assist for individuals free of charge, on 18 June 2026, and points them at Antigravity CLI. A Gemini Code Assist Standard or Enterprise licence is unaffected. [Source](https://developers.googleblog.com/an-important-update-transitioning-gemini-cli-to-antigravity-cli) |
| OpenCode | `npm install -g @opencode/cli`<br>`brew install anomalyco/tap/opencode-v2` | [opencode.ai/docs](https://opencode.ai/docs/) | OpenCode 2 is not yet verified with Aterus. Its documentation does not list the options Aterus uses to resume sessions and choose a model, so those, and sending from the message box, may be unavailable. You can still type in its terminal, and opencode auth login is documented. [Source](https://opencode.ai/docs/cli/) |
| Kiro | See the official install page | [kiro.dev/docs/getting-started/installation](https://kiro.dev/docs/getting-started/installation/) |  |
| Pi | `npm install -g --ignore-scripts @earendil-works/pi-coding-agent` | [github.com/earendil-works/pi](https://github.com/earendil-works/pi) |  |

Each agent has its own account and terms. Aterus never reads, stores or sends your agent credentials.

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/how-it-works-dark.svg">
  <img src="docs/media/how-it-works-light.svg" alt="A paired phone reaches Aterus on your computer through an HTTPS tunnel that starts only when you enable phone access. Aterus runs coding agents in a terminal in your workspace folders, and each agent connects to its own provider." width="900">
</picture>

1. Aterus listens only on `127.0.0.1`. On the computer you open it with a one-use owner link.
2. Each agent runs in its own terminal, starting in a workspace folder you added.
3. When you choose **Enable phone access**, Aterus starts a Cloudflare quick tunnel (the `cloudflared` connector), which gives your computer a temporary HTTPS address. Nothing is reachable from outside before that. Traffic passes through Cloudflare's network on the way.
4. A phone pairs with a QR code that works once and expires after 10 minutes, and you approve it by typing its 6-digit code on the computer.
5. The website, [aterus.pages.dev](https://aterus.pages.dev/), only offers downloads, help and a link back to your own computer. It never sees your sessions.

## Install

### Mac (Apple Silicon)

1. Download [Aterus-mac-arm64.zip](https://github.com/allaboutaryan/Aterus/releases/download/v0.3.1/Aterus-mac-arm64.zip) from the v0.3.1 release. Its SHA-256 is shown beside the download on the [install page](https://aterus.pages.dev/install.html#mac), and in [published.json](https://aterus.pages.dev/published.json).
2. Open the ZIP and move **Aterus.app** to Applications.
3. The build is not yet notarized, so macOS stops the first launch. Only if you trust the download: open **System Settings → Privacy & Security**, scroll down to the message about Aterus, choose **Open Anyway**, then **Open**. (On macOS 15 and later, opening it from the context menu no longer skips this check.)
4. Choose your workspace folder. Aterus opens in your browser on this computer.

The app includes its own runtime and the connector used for phone access. It does not include coding agents.

### Windows

**Recommended: WSL.** Install [Windows Subsystem for Linux](https://learn.microsoft.com/windows/wsl/install) with Ubuntu, install your coding agents inside it, and follow the [Linux](#linux-from-source) steps in the Ubuntu terminal. Open the address Aterus prints in your Windows browser; WSL forwards it to this computer only. Project files and uploads work there.

**Native Windows (experimental).** Run from source. Native Windows has not been fully tested, and project file browsing and uploads are turned off.

1. Install Python 3.10 or later, with the `py` launcher.
2. Download [Aterus-host.zip](https://github.com/allaboutaryan/Aterus/releases/download/v0.3.1/Aterus-host.zip) and extract it.
3. In PowerShell, in the extracted `Aterus` folder:

```powershell
.\Setup-Windows.ps1
.\Start-Aterus.cmd
```

Use agents installed as native programs; `.cmd`, `.bat` and `.ps1` wrappers are not supported.

### Linux (from source)

Use Python 3.9 or later:

```bash
git clone https://github.com/allaboutaryan/Aterus.git
cd Aterus/host
python3 aterus.py --workspace /path/to/your/project
```

Open the private address it prints, on the same computer. For phone access, install cloudflared yourself from [Cloudflare's download page](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) and make sure it is on your `PATH`. Aterus starts it only when you choose **Enable phone access**.

The same command works on macOS from source. See the [usage guide](docs/USAGE.md#run-the-desktop-host-from-source) for the desktop control window.

## Pair your phone

1. On your computer, open **Devices** and choose **Enable phone access**. This starts a secure HTTPS address for your computer. Nothing is reachable from outside until you do this.
2. Choose **Create phone QR code** and scan it with your phone's camera.
3. Your phone shows a 6-digit code. Type it into your computer and approve the device.
4. Add the page to your Home Screen: in Safari, **Share → Add to Home Screen**; in Chrome, the menu, then **Install**.

The QR code works once and expires after 10 minutes. Revoke a device from **Devices** at any time. The phone address changes when phone access restarts; open the current one from Devices, or use [Open my workspace](https://aterus.pages.dev/#connect) on the website.

## Security and privacy

- **Local first.** Agents run on your computer. Aterus has no server of its own that sees your sessions, and it never reads, stores or sends your agent credentials. While phone access is on, the traffic passes through Cloudflare's network, where the tunnel's HTTPS ends; end-to-end encryption between phone and computer is [on the roadmap](#roadmap).
- **Off until you turn it on.** Phone access starts only when you choose it on the computer. Each phone is approved with a code you type, and can be revoked.
- **Bounded.** Agents and file access stay inside the workspace folders you choose. Your home folder, system folders, hidden folders and links are refused. Phones never receive full paths, and only the computer can change workspaces.
- **Strict browser rules.** The app ships no remote scripts, styles or fonts, and runs under a strict Content Security Policy.
- **Tested in isolation.** The host's test suite, including its security regressions, runs in a Docker container with no network, a read-only file system and every capability dropped.

Read [how Aterus protects your work](https://aterus.pages.dev/security.html). To report a vulnerability, follow [SECURITY.md](SECURITY.md); please don't open a public issue for security problems.

## FAQ

**Does Aterus send my code anywhere?** Aterus itself does not. Each agent sends what it needs to its own provider, as it would in a normal terminal. When you enable phone access, your phone reaches your computer over HTTPS through a Cloudflare tunnel.

**Which agents work?** Claude Code, Codex, Gemini CLI, OpenCode, Kiro and Pi. Features vary by agent and version; see [Supported agents](#supported-agents).

**Do I need an account with Aterus?** No. You need an account with each agent you use.

**Does it cost anything?** No. Aterus is free and open source, and phone access uses Cloudflare's free quick tunnel. Your agents' own plans still apply.

**Is there an iPhone or Android app?** Aterus is a web app you add to your Home Screen, so there is nothing to install from an app store. It is designed for iPhone Safari first; Chrome can install it too. Formal checks on physical phones are still listed as not done in [host/VALIDATION.md](host/VALIDATION.md).

**Can I resume a session I started earlier?** Yes, where the agent supports it. Aterus can also attach to a running OpenCode server. It cannot take over a terminal that is already open elsewhere.

**What happens if my computer sleeps?** Your phone cannot reach it until it wakes up. Keep the computer awake and online while you work from your phone.

## Troubleshooting

| Problem | What to try |
| --- | --- |
| An agent shows **Not installed** | Install it on this computer (see [Coding agents](#supported-agents)), check it runs in a normal terminal, then reopen Aterus. |
| "needs you to sign in" on a session | Use the **Sign in** button on the notice, or the agent's own sign-in in a terminal. |
| macOS will not open the app | The build is not notarized yet. If you trust the download, open it once, then choose **Open Anyway** in **System Settings → Privacy & Security**. |
| The dashboard does not open | Choose **Open Aterus** in the app window. Make sure another copy is not already running. |
| The phone cannot reach the computer | Keep the computer awake and online. Check **Devices** for the current address; it changes when phone access restarts. |
| The QR code or pairing request expired | Create a new QR code on the computer and try again. |
| "Reconnecting" banner | Aterus retries by itself. Choose **Retry now**, or check that Aterus is still running on the computer. |
| "Aterus restarted on your computer" | Sessions that were running have stopped. Start them again; agents that support it can resume. |
| Claude Code works but OpenCode does not | Each agent has its own sign-in and settings. Claude Code's sign-in does not set up OpenCode. |
| The website is slow at first | It runs on a free plan that sleeps when idle. Wait a moment and retry. |

Still stuck? [Open an issue](https://github.com/allaboutaryan/Aterus/issues) with your system, versions, steps and the visible error. Leave out owner links, pairing codes and private project content.

## Roadmap

Planned next, in this order. None of it is released yet.

- **End-to-end encryption** between your phone and your computer, inside the tunnel.
- **Your own relay** on your own free Cloudflare account, for a stable phone address. The quick tunnel stays as a fallback, off by default.
- **Signed app updates.** The computer signs each app build, and phones refuse an update it did not sign.
- **Moving phones and push** that keep working as the phone changes networks.
- **A Tailscale Funnel guide** as another way to connect.

See [CHANGELOG.md](CHANGELOG.md) for what has shipped.

## Development

The public website and its small server need Node.js 22 or later (Render uses Node 24):

```bash
npm test      # website, browser and host fixture tests
npm start     # http://localhost:10000
npm run test:security   # host test suite in an isolated Docker container
npm run test:e2e:install   # once: Chromium for the browser tests, into node_modules/.cache only
npm run test:e2e   # browser tests against a local host (127.0.0.1, fake agent, no tunnel)
ATERUS_E2E_PYTHON=/path/to/python npm run test:e2e   # with a Python that has host/requirements-push.txt, the push test runs too (alerts are recorded, never sent)
npm run test:tunnel:install   # once: WebKit and Chromium for the opt-in real-tunnel test
npm run test:tunnel   # opt-in, needs the internet: a real Quick Tunnel, two emulated phones, timed
```

See [DEPLOY.md](DEPLOY.md) for Render, and [CHANGELOG.md](CHANGELOG.md) for what changed.

### Build the Mac app

The build uses Python 3.13.15 exactly (the version the notices name) in a fresh virtual environment, and installs only the hash-pinned build requirements:

```bash
python3.13 -m venv /path/to/build-venv
/path/to/build-venv/bin/python -m pip install --require-hashes --only-binary :all: -r host/requirements-build.txt
/path/to/build-venv/bin/python host/download_connector.py --install   # checks cloudflared's SHA-256; starts no tunnel
/path/to/build-venv/bin/python host/build-desktop.py --dist-dir /path/to/output
```

## Contributing

Bug reports, ideas and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first, and follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

Aterus's own code is available under either the [MIT License](LICENSE-MIT) or the [Apache License, Version 2.0](LICENSE-APACHE), at your option (`MIT OR Apache-2.0`). See [LICENSE](LICENSE).

Bundled third-party components (xterm.js, the QR code encoder, Python, PyInstaller, cloudflared and pywinpty) keep their own licenses. They are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Host downloads and the desktop app include these files.
