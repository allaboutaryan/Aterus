<div align="center">

# Aterus

**Your coding agents, within reach.**

Run coding agents on your own computer. Pick up the conversation from your phone.

[Website](https://aterus.onrender.com/) · [Install](https://aterus.onrender.com/install.html) · [Security](https://aterus.onrender.com/security.html) · [Usage guide](docs/USAGE.md) · [Report an issue](https://github.com/allaboutaryan/Aterus/issues)

</div>

[![The Aterus website: run your coding agents on your computer and continue from your phone](docs/images/website-home.png)](https://aterus.onrender.com/)

*The Aterus website. The computer and phone artwork is an illustration, not a live session.*

Aterus is a small app that runs on the computer where your projects live. It starts coding agents (Claude Code, Codex, Gemini, OpenCode, Kiro and Pi) in a terminal inside a folder you choose, and shows them in your browser. Pair your phone and you can read live output, send prompts and answer approvals while you are away from your desk. Aterus itself never sends your code anywhere: the agents run on your computer and talk only to their own providers, and your phone reaches your computer through a secure tunnel you turn on.

> **Development build (v0.2.0).** The Mac app is not yet notarized by Apple. On Windows, use WSL (native Windows is experimental), and Linux runs from source. See [what is verified](host/VALIDATION.md).

## Quick start

1. **Install Aterus** on your computer. On a Mac with Apple Silicon, [download the app](https://aterus.onrender.com/Aterus-mac-arm64.zip). For Windows or Linux, see [Install](#install).
2. **Choose a workspace folder** when Aterus opens. Sessions and file access stay inside it.
3. **Install and sign in to a coding agent** on the same computer (see [Coding agents](#coding-agents)). The welcome page has a **Sign in** button for each agent.
4. **Start a session**: choose **＋ New session**, pick an agent and a folder, and start.
5. **Pair your phone** from **Devices** (see [Pair your phone](#pair-your-phone)).

## Install

### Mac (Apple Silicon)

1. Download [Aterus-mac-arm64.zip](https://aterus.onrender.com/Aterus-mac-arm64.zip). Its SHA-256 is in [releases.json](https://aterus.onrender.com/releases.json).
2. Open the ZIP and move **Aterus.app** to Applications.
3. The build is not yet notarized, so macOS stops the first launch. Only if you trust the download: open **System Settings → Privacy & Security**, scroll down to the message about Aterus, choose **Open Anyway**, then **Open**. (On macOS 15 and later, opening it from the context menu no longer skips this check.)
4. Choose your workspace folder. Aterus opens in your browser on this computer.

The app includes its own runtime and the connector used for phone access. It does not include coding agents.

### Windows

**Recommended: WSL.** Install [Windows Subsystem for Linux](https://learn.microsoft.com/windows/wsl/install) with Ubuntu, install your coding agents inside it, and follow the [Linux](#linux-from-source) steps in the Ubuntu terminal. Open the address Aterus prints in your Windows browser; WSL forwards it to this computer only. Project files and uploads work there.

**Native Windows (experimental).** Run from source. Native Windows has not been fully tested, and project file browsing and uploads are turned off.

1. Install Python 3.10 or later, with the `py` launcher.
2. Download [Aterus-host.zip](https://aterus.onrender.com/Aterus-host.zip) and extract it.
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

### Coding agents

If Aterus shows an agent as **Not installed**, install it on the same computer with its official command, then sign in from Aterus. These commands come from each agent's official install page (checked 2026-12-09). Aterus shows the same guidance in the app.

| Agent | Install | Official install page | Note |
| --- | --- | --- | --- |
| Claude Code | `brew install --cask claude-code`<br>`npm install -g @anthropic-ai/claude-code` | [code.claude.com/docs/en/setup](https://code.claude.com/docs/en/setup) |  |
| Codex | `npm install -g @openai/codex`<br>`brew install --cask codex` | [github.com/openai/codex](https://github.com/openai/codex) |  |
| Gemini | `npm install -g @google/gemini-cli`<br>`brew install gemini-cli` | [geminicli.com/docs/get-started/installation](https://geminicli.com/docs/get-started/installation/) | Google says Gemini CLI was replaced by Antigravity CLI on 18 June 2026 for unpaid tier and Google One users. [Source](https://geminicli.com/docs/get-started/installation/) |
| OpenCode | `npm install -g @opencode/cli`<br>`brew install anomalyco/tap/opencode-v2` | [opencode.ai/docs](https://opencode.ai/docs/) | OpenCode 2 is not yet verified with Aterus. Its documentation does not list the options Aterus uses to resume sessions and choose a model, so those, and sending from the message box, may be unavailable. You can still type in its terminal, and opencode auth login is documented. [Source](https://opencode.ai/docs/cli/) |
| Kiro | See the official install page | [kiro.dev/docs/cli/installation](https://kiro.dev/docs/cli/installation/) |  |
| Pi | `npm install -g --ignore-scripts @earendil-works/pi-coding-agent` | [github.com/earendil-works/pi](https://github.com/earendil-works/pi) |  |

Each agent has its own account and terms. Aterus never reads, stores or sends your agent credentials.

## Pair your phone

1. On your computer, open **Devices** and choose **Enable phone access**. This starts a secure HTTPS address for your computer. Nothing is reachable from outside until you do this.
2. Choose **Create phone QR code** and scan it with your phone's camera.
3. Your phone shows a 6-digit code. Type it into your computer and approve the device.
4. Add the page to your Home Screen: in Safari, **Share → Add to Home Screen**; in Chrome, the menu, then **Install**.

The QR code works once and expires after 10 minutes. Revoke a device from **Devices** at any time. The phone address changes when phone access restarts; open the current one from Devices, or use [Open my workspace](https://aterus.onrender.com/#connect) on the website.

## Troubleshooting

| Problem | What to try |
| --- | --- |
| An agent shows **Not installed** | Install it on this computer (see [Coding agents](#coding-agents)), check it runs in a normal terminal, then reopen Aterus. |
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

## FAQ

**Does Aterus send my code anywhere?** Aterus itself does not. Each agent sends what it needs to its own provider, as it would in a normal terminal. When you enable phone access, your phone reaches your computer over HTTPS through a Cloudflare tunnel. The Aterus website only offers downloads and help.

**Which agents work?** Claude Code, Codex, Gemini, OpenCode, Kiro and Pi. Features vary by agent and version.

**Do I need an account with Aterus?** No. You need an account with each agent you use.

**Can I resume a session I started earlier?** Yes, where the agent supports it. Aterus can also attach to a running OpenCode server. It cannot take over a terminal that is already open elsewhere.

**What happens if my computer sleeps?** Your phone cannot reach it until it wakes up. Keep the computer awake and online while you work from your phone.

## Security

Agents run on your computer, starting in the workspace folder you choose. Phone access is off until you turn it on, each phone is approved with a code you type on your computer, and you can revoke any device. Read [how Aterus protects your work](https://aterus.onrender.com/security.html).

To report a vulnerability, follow [SECURITY.md](SECURITY.md). Please don't open a public issue for security problems.

## Development

The public website and its small server need Node.js 22 or later (Render uses Node 24):

```bash
npm test      # website, browser and host fixture tests
npm start     # http://localhost:10000
npm run test:security   # host test suite in an isolated Docker container
npm run test:e2e:install   # once: Chromium for the browser tests, into node_modules/.cache only
npm run test:e2e   # browser tests against a local host (127.0.0.1, fake agent, no tunnel)
ATERUS_E2E_PYTHON=/path/to/python npm run test:e2e   # with a Python that has host/requirements-push.txt, the push test runs too (alerts are recorded, never sent)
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

## License

Aterus's own code is available under either the [MIT License](LICENSE-MIT) or the [Apache License, Version 2.0](LICENSE-APACHE), at your option (`MIT OR Apache-2.0`). See [LICENSE](LICENSE).

Bundled third-party components (xterm.js, the QR code encoder, Python, PyInstaller, cloudflared and pywinpty) keep their own licenses. They are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Host downloads and the desktop app include these files.
