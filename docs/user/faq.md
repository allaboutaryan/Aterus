# FAQ

## Is Aterus a harness?

No. A harness turns an LLM into an agent (tools, execution loop, and results)—like Claude Code's Agent SDK or Codex App Server. Aterus drives those harnesses through one fast interface; it does not work without at least one installed agent.

Bring your own: Claude Code, Codex, Grok Build, OpenCode, Google Antigravity, Kiro, Pi, Muse Code, fx, GitHub Copilot, or any [ACP agent](./providers-acp.md). See [Provider setup](./install.md#providers). (Longer read: [What is a harness?](https://t3.gg/blog/post/what-is-a-harness))

## Why use Aterus instead of Claude Code or the Codex app?

- **Bring your own subscription**: Use Claude, Codex, and every other agent you already have installed in one place.
- **Remote-first**: Run `aterus up` on any box and drive it from anywhere.
- **Native mobile app**: Approve steps, review PRs, and steer threads from iOS and Android.
- **Open source (MIT)**: Fork the source code under your own branding if you ever want something different.

## Can I use Aterus with my Claude Code subscription?

Yes.

## How much does Aterus cost?

Nothing. You pay your own model/agent providers. Aterus Connect is free for up to 3 connected host machines per account (phones and browsers don't count). You can also self-host or use LAN/Tailscale.

## Can I fork or redistribute Aterus?

Yes, for the source code. The [MIT License](https://github.com/allaboutaryan/Aterus/blob/main/LICENSE) covers source code only—not Aterus's trademarks, name, wordmark, logos, or icons. Any public fork or build must use its own branding and clearly state that it is unofficial and not affiliated with Aterus See [TRADEMARK.md](https://github.com/allaboutaryan/Aterus/blob/main/TRADEMARK.md).

## Can I connect more than 3 machines with Aterus Connect?

Free Aterus Connect accounts can link up to 3 host machines. The relay operator can raise a specific account's cap, and a self-hosted relay sets its own default (see [Aterus Connect setup](../operations/02_connect-setup.md)). Phones and browsers don't count toward the cap.

## Why is my Claude 5-hour limit draining so fast?

Since v0.1.7, Claude in Aterus drains your 5-hour limit at the same rate as Claude Code directly (an earlier Anthropic Agent SDK discrepancy has been resolved). If you still see it, [update Aterus](./updating.md) on the machine running your agents.

## How do I use Aterus remotely?

Your agents run wherever the Aterus server runs (desktop, server, or VPS). Run `aterus up` on that machine and connect via Aterus Connect, LAN, Tailscale, or [aterus-app.pages.dev](https://aterus-app.pages.dev). See [Remote access](./remote-access.md).

## How do I use Aterus on my phone?

Install the [iOS](https://github.com/allaboutaryan/Aterus/releases) or [Android](https://github.com/allaboutaryan/Aterus/releases) app and connect it to your computer with Aterus Connect or a pairing link. The phone is a remote control—your host computer runs the agents and must stay on. See [Mobile app](./install.md#mobile-app) and [Remote access](./remote-access.md).

## Why does Aterus Connect keep disconnecting?

Open **Settings → Environments**, select the machine, and choose **Details**—the first failed check identifies the cause. See [Aterus Connect troubleshooting](./aterus-connect-troubleshooting.md). Tailscale also works great as a direct fallback.

## Will I get banned for using my subscription?

No. Aterus stays within the TOS of Claude Code, Codex, Google Antigravity, Grok Build, and official ACP bindings.

## Can I add a bunch of accounts for one provider?

Aterus intentionally does not include an automatic multi-account switcher to avoid risking provider TOS bans. Adding a separate work/personal account is supported ([Codex](./providers-codex.md#use-multiple-accounts), [Claude](./providers-claude.md#multiple-accounts-and-presets)). For larger pools managed externally (e.g. via [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI)), Aterus can display pooled limits under Usage ([Connect a hub](./usage.md#connect-a-cliproxyapi-hub)).

## Can I use an API key or OpenRouter instead of a subscription?

Yes. Add another provider instance in **Settings → Providers** with its own environment variables and endpoint (your subscription setup stays untouched). See [OpenRouter for Claude](./providers-claude.md#openrouter-and-local-routers) and [Providers](./install.md#providers).

## Does Aterus support local models?

No. Aterus focuses on frontier coding agents.

## Does my code go to Aterus servers?

No. Code and prompts go directly from your machine to your chosen provider. With Aterus Connect, traffic travels over a Cloudflare tunnel (`cloudflared` on your machine); Aterus's relay coordinates the link without proxying your HTTP/WebSocket sessions.

By default, Aterus sends usage events with hashed IDs, provider and model names, token counts and timings. A custom model name is replaced by a label. Connection diagnostics are also on. Choose **Off**, **Minimal** or **Full** in **Settings → General → Privacy & telemetry** in the web or desktop app, or set `ATERUS_TELEMETRY_ENABLED=false` or `DO_NOT_TRACK=1` on the host. The mobile app's own crash reports and connection traces have separate switches in **Settings → About Aterus → Diagnostics**. See [Product usage data](./telemetry.md).

## Worktrees are eating my disk. How do I clean them up?

Enable automatic cleanup in **Settings → Worktrees → Cleanup**, or run **Delete now** in **Settings → Maintenance → Cleanup**. See [Storage cleanup](./project-settings.md#storage-cleanup).

## Is there voice input?

Yes—on-device speech on iOS, Android, and macOS 26+ desktop, or via a paired environment on web/desktop/mobile. See [Voice input](./voice-input.md).

## Does it work on Windows, Mac, and Linux?

Yes, all three (desktop app and CLI). Note: there is no standalone `aterus` binary for Intel Macs (use the desktop app there), and Windows users can also run agents inside WSL. See [Install](./install.md).

## Why is my provider not showing up?

Usually the provider CLI is not installed, not signed in, or not on the `PATH` of the **server machine** (especially with version managers). Authenticate on the server machine first (e.g. `codex login` or `claude auth login`) and set **Command** in **Settings → Providers** if needed.
