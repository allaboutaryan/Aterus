# Using Aterus

**Main website: [https://aterus.pages.dev/](https://aterus.pages.dev/)**

[Back to the README](../README.md) · [Deployment guide](../DEPLOY.md) · [Host connection reference](../host/CONNECT.md)

Aterus connects a desktop host to approved browser devices. Your computer runs the agents. The public Render website provides downloads and a connection launcher; it does not run your agents or store their sessions.

## 1. Install the Mac app

You need an Apple Silicon Mac, a project folder, and an installed agent CLI with its own working login or provider configuration.

1. Open the [website](https://aterus.pages.dev/#install) on your Mac.
2. Download [Aterus-mac-arm64.zip](https://github.com/allaboutaryan/Aterus/releases/download/v0.3.1/Aterus-mac-arm64.zip). Its SHA-256 is shown beside the download on the [install page](https://aterus.pages.dev/install.html#mac).
3. Extract the ZIP to obtain `Aterus.app`, then move it to Applications.
4. Open Aterus and use **Choose workspace…** to select your project folder.
5. The browser dashboard should open. If it does not, select **Open Aterus** in the app's control window.

The packaged app includes its runtime and HTTPS connector. It does not include your coding agents or their subscriptions. This is an ad-hoc signed development build without Apple notarization. If macOS prevents opening it, review its security message yourself; if you trust the download, open **System Settings → Privacy & Security** and choose **Open Anyway** (on macOS 15 and later, opening it from the context menu no longer skips this check). Source setup below is an alternative.

Choose the narrowest useful project folder. Sessions must stay within that folder or its subfolders. Choosing a different workspace restarts the host, so finish active work first.

## 2. Start a coding session

1. Install and sign in to your chosen CLI on the Mac. If Aterus shows it as **Not installed**, the welcome page, Help and the [install page](https://aterus.pages.dev/install.html#agents) list its official install command. Confirm that it works in a normal terminal before using it through Aterus.
2. In Aterus, select **＋ New session**.
3. Select an **Agent**: Claude Code, Codex, Kiro, OpenCode, Gemini or Pi.
4. Enter a **Session name** and a **Workspace path** inside the selected workspace root.
5. Leave **Model** empty to use the CLI's default, or select a model supported by that CLI.
6. Leave **Native session ID** empty for a new conversation. Select **Open session ↗**.
7. Enter prompts in the message field and select **Send**, or type directly into the terminal. Respond to the agent's normal permission prompts when they appear.

**Controls:** use Enter, arrow keys, Tab or Esc as needed. **Ctrl+C** sends an interrupt; **End session** stops an Aterus-managed agent terminal. Closing the terminal dialog only closes the view. Quitting the desktop host stops the agents it owns; live terminals do not survive a host restart.

The dashboard can detect installations and probe account readiness, but “installed” or “signed in” does not prove that a model response will succeed. Kiro's real model-response workflow remains unverified in this build.

## 3. Pair a phone

Keep the Mac and Aterus running throughout this process.

1. On the owner computer, open **Devices** in the Aterus dashboard.
2. Select **Enable phone access**. This intentionally starts the bundled Cloudflare connector and creates a temporary public HTTPS address. Wait until the connection is ready.
3. Select **Create phone QR code**.
4. Scan the QR with the phone camera and open the link in Safari on iPhone, or Chrome on Android.
5. Complete the device-name form if shown. Your phone then shows a 6-digit code.
6. On the Mac, type that code into the pending request and approve it. The phone can now open that host's workspace and sessions. Three wrong codes turn the request down.

The QR/pairing link is private and temporary. Do not publish it, its code, the startup owner URL or screenshots containing them. Create a fresh QR if it expires. Approve only devices you recognize. Physical phone pairing and cellular access still need verification on real devices.

**To stop access:** use **Devices → Turn off tunnel** to stop the public route. Use **Revoke** beside a paired device to remove its authorization. Stopping a tunnel does not erase device registrations; revocation is the way to remove a device's permission.

A new tunnel may receive a different address. Use the address currently displayed in Devices. `127.0.0.1` on your phone refers to the phone, not your Mac.

## 4. Add Aterus to your Home Screen

For terminal control, install the **paired host's HTTPS page** after pairing:

- **iPhone / iPad:** open the paired host in Safari → Share → Add to Home Screen → Add.
- **Android:** open the paired host in Chrome → browser menu → Install / Add to Home Screen when offered.
- **Desktop:** Chrome or Edge may show an install action in the address bar or browser menu.

You can also install the [public Render website](https://aterus.pages.dev/). That installs a setup and connection launcher. It does not automatically connect to a Mac or replace the paired host's terminal app.

Offline mode provides a cached public shell. It cannot control agents while the computer or network is unavailable. Background push notifications are not implemented.

## 5. Return to your workspace

Open your paired host's Home Screen app or saved HTTPS address. Alternatively:

1. Visit [aterus.pages.dev/#connect](https://aterus.pages.dev/#connect).
2. Enter the HTTPS origin currently shown in the Mac's Devices panel, for example `https://your-host.trycloudflare.com`.
3. Select **Open my workspace ↗**.

Enter only the HTTPS origin, without credentials, paths, pairing codes, query parameters or fragments. The public launcher navigates to your host, where authentication happens. If the host address changed, use the new address and complete pairing again if required.

## 6. Resume or attach an existing session

**Saved-session resume:** use **＋ New session → Refresh native sessions** where the CLI supports discovery, or supply a valid **Native session ID**. Resume depends on that CLI's supported flags and saved state; it is separate from live attachment.

**Live OpenCode attachment:** select **Attach existing → OpenCode · live shared server**. Find an eligible owned loopback server, discover its sessions and choose the exact session inside your authorized workspace. Enter the server's existing password if required. Detaching closes Aterus's frontend and leaves the original external server/session running. See the [host reference](../host/CONNECT.md#attach-an-already-running-opencode-session) for requirements.

**Other external terminals:** generic interactive takeover is not available. The optional macOS Terminal integration is read-only and requires `--external-terminal-view` at host startup. Do not expect Aterus to control an arbitrary terminal that was already open.

## Use your own relay (optional)

By default Aterus reaches your phone through a tunnel, and that needs nothing from you. The
shared relay has a daily free-tier ceiling that everybody using it shares; deploying your own
Worker moves that allowance onto your own free Cloudflare account, where nobody else's traffic
can spend it.

You need a Cloudflare account. It is free, and so is everything below.

1. Install Wrangler and sign in:

   ```sh
   npm install -g wrangler
   wrangler login
   ```

2. Deploy from the `relay/` folder of this repository:

   ```sh
   cd relay
   wrangler deploy
   ```

   It prints the address it published, in the form
   `https://relay.<your-subdomain>.workers.dev`.

3. In Aterus, open **Settings → Your own relay**, paste that address and press **Save**.

Aterus keeps the origin only — the scheme and the hostname. It must be an `https://` address,
and it cannot be `localhost` or anything else on your own machine, since a phone somewhere else
has to be able to reach it. If the address is refused, the message says which of those it was.

**Saving an address switches nothing on.** Phone access still waits for the same single, explicit
tap it always has. To go back to the shared relay and the tunnel, clear the field and press Save.

Your own Worker sees exactly what the shared one sees, which is very little: that a room exists,
that two parties are connected, how many bytes moved and when — never a prompt, a file name, a
path, or terminal output. `relay/README.md` explains why, and is equally plain about what it
does not protect you from.

## Run the desktop host from source

### macOS / POSIX terminal host

Use Python 3.9+ on macOS. Linux source support is present but not runtime-verified here.

```bash
git clone https://github.com/allaboutaryan/Aterus.git
cd Aterus/host
python3 aterus.py --workspace /absolute/path/to/your/project --data-dir "$HOME/.aterus"
```

Open the private startup URL printed in the terminal on that same computer. Keep the terminal running. To change the authorized root, stop the host and restart with a different `--workspace`.

For the desktop control window from the source folder on macOS:

```bash
python3 desktop.py
```

This requires a Python installation with Tk support. `Setup-Mac.command` installs the connector and opens the control window; the plain `aterus.py` command above starts the local host without automatically installing or enabling a tunnel. Custom HTTPS proxy/VPN setup is documented in [host/CONNECT.md](../host/CONNECT.md).

### Windows source setup — experimental

1. Download and extract [Aterus-host.zip](https://github.com/allaboutaryan/Aterus/releases/download/v0.3.1/Aterus-host.zip), or clone the repository and open `host/`.
2. Install Python 3.10+ with the `py` launcher. Use native agent executables; `.cmd`, `.bat` and `.ps1` agent shims are not supported.
3. In PowerShell, inside the extracted `Aterus` folder or repository `host` folder, run:

```powershell
.\Setup-Windows.ps1
.\Start-Aterus.cmd
```

The setup uses the organization's existing script policy; it does not change it. Native Windows execution and descendant-process cleanup remain unverified. File uploads, previews and downloads are disabled on Windows in this build.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Website is slow on the first request | Render Free can cold-start after inactivity. Wait and retry. The five-minute monitor is not an uptime guarantee. |
| Agent is unavailable or cannot sign in | Verify the CLI works outside Aterus under the same Mac account, then refresh/reopen the host. Check its PATH and provider configuration. |
| Claude works but OpenCode fails | Each CLI has its own configuration. Claude's login does not configure OpenCode's provider or model. |
| Workspace path is rejected | Choose a project inside the host's selected workspace root. Restart with the intended root if necessary. |
| Mac dashboard will not open | Select **Open Aterus** in the control window. Check that another host is not already running on the same port/data directory. |
| Phone cannot reach the host | Keep the Mac awake and online. Check tunnel status and use its current HTTPS address, not localhost. |
| QR or pairing request expired | Create a new QR on the owner computer and type the new code shown on the phone. |
| Public website opens but no sessions appear | Open or pair the desktop host. The public site has no private session dashboard. |
| App icon opens an old tunnel address | Open the current address from Devices. Remove/reinstall the old shortcut if necessary. |
| Changes are missing after an update | Accept the app's **Update & reload** action when offered. Desktop archive updates are manual. |

Report reproducible problems in [GitHub Issues](https://github.com/allaboutaryan/Aterus/issues). Include your OS, Aterus/CLI version, steps and the visible error. Omit owner links, pairing codes, access tokens and private project content.

For current test evidence and remaining limits, see [host/VALIDATION.md](../host/VALIDATION.md).
