<div align="center">

# Aterus

**Your coding agents, within reach.**

Run agents on your computer. Pick up the conversation from a paired phone.

[Open Aterus](https://aterus.onrender.com/) · [Download for Mac](https://aterus.onrender.com/Aterus-mac-arm64.zip) · [Usage guide](docs/USAGE.md) · [Report an issue](https://github.com/allaboutaryan/Aterus/issues)

</div>

[![Aterus live website with desktop and phone connection overview](docs/images/website-home.png)](https://aterus.onrender.com/)

*Screenshot of the live website. The computer and phone artwork is a product illustration, not a connected terminal session.*

## Start here

1. Open **[aterus.onrender.com](https://aterus.onrender.com/)** and select **Download for Mac**.
2. Extract the ZIP, move `Aterus.app` to Applications, and open it on an Apple Silicon Mac.
3. Choose your project folder. Select **Open Aterus** if the local dashboard does not open automatically.
4. Install and sign in to the agent CLI you want to use on that computer. In the dashboard, select **＋ New session**, choose the agent and project path, then **Open session ↗**.
5. For phone access, open **Devices → Enable phone access → Create phone QR code**. Scan on your phone, compare the six-digit verification code, and approve the request on your computer.

Keep the computer awake and Aterus running. For detailed steps, source installation, existing sessions and troubleshooting, read the **[usage guide](docs/USAGE.md)**.

> **Development build:** the Mac app is not Apple Developer ID signed or notarized. Physical phone workflows, native Windows execution and real Kiro model responses still need verification. See [validation evidence](host/VALIDATION.md).

## What Aterus does

- Presents Claude Code, Codex, Kiro, OpenCode, Gemini and Pi adapters in one local dashboard. Each CLI needs its own installation and account; capabilities vary by version.
- Runs interactive terminals with prompts, approvals, keyboard controls and session history.
- Lets you pair and revoke phone/browser devices from the owner computer.
- Provides project file browsing, text previews, downloads and new-file uploads on supported hosts.
- Offers native saved-session resume where supported, plus live attachment to eligible local OpenCode servers.
- Provides a public website with desktop downloads, setup guidance and an installable connection launcher.

## One link, two roles

| Surface | What it does |
| --- | --- |
| **[aterus.onrender.com](https://aterus.onrender.com/)** | Public website, downloads, setup/connection launcher and release/health API. Hosted together on Render Free. |
| **Your desktop host** | Runs your agents and handles project files, terminals, authentication and device approval. |
| **Your paired phone** | Opens the desktop host's HTTPS address to use its agents. Installing the public launcher alone does not pair a computer. |

The website's **Open my workspace** form accepts the HTTPS origin shown in your computer's Devices panel. Pairing happens on that host. A central multi-user relay is not implemented.

## Downloads and useful links

| Link | Purpose |
| --- | --- |
| [Main website](https://aterus.onrender.com/) | Start here on a computer or phone |
| [Mac Apple Silicon app](https://aterus.onrender.com/Aterus-mac-arm64.zip) | Bundled desktop host, development build v0.1.1 |
| [Host source / Windows setup](https://aterus.onrender.com/Aterus-host.zip) | Python source and setup scripts; Windows remains unverified |
| [Checksums](https://aterus.onrender.com/releases.json) | Published archive SHA-256 hashes and verification scope |
| [Health check](https://aterus.onrender.com/healthz) | Public service status; expected `status: ok`, `relay: false` |
| [Release API](https://aterus.onrender.com/v1/releases) | Public release metadata |
| [Usage guide](docs/USAGE.md) | Install, start a session, pair a phone and troubleshoot |
| [Deployment guide](DEPLOY.md) | GitHub → Render configuration and monitoring |

## Platform support

| Platform | Current scope |
| --- | --- |
| macOS Apple Silicon | Packaged desktop download; bundled runtime and HTTPS connector |
| iPhone / iPad | Safari browser/PWA client; physical installation and remote pairing still require verification |
| Android | Browser/PWA client; physical installation and remote pairing still require verification |
| Windows | Source setup with Python 3.10+ and native agent executables; native execution unverified and file operations disabled |
| Linux | Source implementation includes POSIX support; no packaged download or verified Linux runtime in this build |

## Run from source

For the desktop host on macOS with Python 3.9+:

```bash
git clone https://github.com/allaboutaryan/Aterus.git
cd Aterus/host
python3 aterus.py --workspace /absolute/path/to/your/project --data-dir "$HOME/.aterus"
```

Open the private startup URL printed in that terminal **on the same computer**. Keep its one-use owner credential private. The host listens locally on port `4380` by default. See the [usage guide](docs/USAGE.md#run-the-desktop-host-from-source) for the desktop control window and connector setup.

For the public website/API, use Node.js 22+ (Render is configured for Node 24):

```bash
npm test
npm start
```

Open `http://localhost:10000`. The same server serves the website, public downloads and API. HTTPS is required for production PWA installation.

Host verification:

```bash
cd host
python3 -m unittest discover -s tests -q
node tests/test_browser_glue.cjs
```

The saved isolated Docker run reports 97 passed tests and one skipped Windows test, including eight passing security regressions. That result applies to the source revision recorded in [host/VALIDATION.md](host/VALIDATION.md); it does not establish physical-device or all-platform verification.

## Availability and current limits

Render and UptimeRobot use their Free plans. UptimeRobot checks `/healthz` every five minutes. Checks can help prevent idle sleep, but cold starts, service restarts and free-tier limits still apply.

Background push, a managed central relay, signed automatic desktop updates and arbitrary control of already-open external terminals are unfinished. Your computer must remain awake and connected for phone access. Cloudflare tunnel addresses are temporary and change when restarted.

Desktop downloads include third-party notices. SHA-256 checksums verify archive integrity; they are not a code-signing or notarization certificate.

## License

Aterus's own code is available under either the [MIT License](LICENSE-MIT) or the [Apache License, Version 2.0](LICENSE-APACHE), at your option (`MIT OR Apache-2.0`). See [LICENSE](LICENSE).

Bundled third-party components (xterm.js, the QR code encoder, Python, PyInstaller, cloudflared and pywinpty) keep their own licenses. They are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Host downloads and the desktop app include these files.

<details>
<summary>View the full website screenshot</summary>

![Full Aterus website: introduction, setup, workspace connection, downloads and FAQs](docs/images/website-full.png)

</details>
