# CLI reference (`aterus`)

The `aterus` command runs and manages Aterus servers, background services, remote access, threads, workflows, and diagnostics. Run `aterus --help` or `aterus <command> --help` for full flags.

See [Install Aterus](./install.md#command-line) for installation (`curl -fsSL https://aterus.pages.dev/install.sh | sh`, `irm https://aterus.pages.dev/install.ps1 | iex`, or `npx aterus@latest`).

## Running and connecting

| Command                          | Description                                                                                                                          |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `aterus [path]` / `aterus start` | Start a foreground server and open the web app (optionally in a project directory).                                                  |
| `aterus serve`                   | Start the server without opening a browser (`--lan`, `--tailscale-serve`, `--host`, `--port`, `--base-dir`).                         |
| `aterus app [path]`              | Open a directory as a project/thread in the running desktop app.                                                                     |
| `aterus up`                      | Interactive setup for remote access (Aterus Connect and/or LAN) plus background service (`--connect`, `--lan`, `--no-lan`, `--yes`). |
| `aterus connect`                 | Manage Aterus Connect (`aterus connect`, `--for <email>`, `request`, `status`, `login`, `logout`, `link`, `unlink`).                 |
| `aterus status`                  | Show how other devices can reach this host (`--json`).                                                                               |
| `aterus pair`                    | Generate a one-time pairing URL / QR code (`--tailscale`, `--scope <scope>`).                                                        |

## Background service and updates

| Command                   | Description                                                                                                                                         |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `aterus service`          | Manage the background service (`install`, `status`, `restart`, `uninstall`, `protect [--undo]`). See [Background service](./background-service.md). |
| `aterus update [version]` | Update `aterus` and the service (`--channel nightly`, `--allow-downgrade`, `--yes`).                                                                |
| `aterus install`          | Install this version as the `aterus` command. To install the background service, run `aterus service install`.                                      |
| `aterus uninstall`        | Remove the launcher, background service, and downloaded versions (keeps `~/.aterus/userdata` and `service.env`).                                    |

## Threads, projects, and workflows

| Command           | Description                                                                                                                                                                                                                                          |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `aterus thread`   | Script threads on the host (`start`, `send`, `show`, `configure`, `settle`, `unsettle`, `list`; supports `--wait`, `--json`, `--worktree`, `--provider`, `--model`, `--option`). See [Host scripts](./outside-agents.md#host-scripts-aterus-thread). |
| `aterus project`  | Manage projects on the host (e.g. `aterus project add <path> --track <folder>`).                                                                                                                                                                     |
| `aterus workflow` | Start and steer durable workflows (`start`, `list`, `show`, `resume`, `cancel`, `questions`, `signal`, `withdraw`, `hooks`, `store`). See [Workflows](./workflows.md).                                                                               |

## Environments, auth, themes, and policy

| Command              | Description                                                                                                                                                                               |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `aterus environment` | Name this environment on every device (`aterus environment name "Big Box"`, `--reset`), or link peer environments (`link <addr> --pairing-code <code> --access <mode>`, `--from <file>`). |
| `aterus auth`        | Manage pairing codes, sessions, and Aterus Connect device approvals (`pairing create`, `session list/revoke/issue`, `connect-device list/approve/revoke`).                                |
| `aterus theme`       | Manage server-published themes (`set <id>`, `clear`, `show`). See [Appearance](./appearance.md#environment-themes).                                                                       |
| `aterus policy`      | Validate, inspect, sign, and generate MDM/GPO templates for [managed policies](./managed-policy.md) (`check`, `show`, `settings`, `templates`, `sign`).                                   |

## Diagnostics and maintenance

| Command                | Description                                                                                                |
| ---------------------- | ---------------------------------------------------------------------------------------------------------- |
| `aterus doctor`        | Inspect database size and reclaim disk space (`--dry-run`, `--fix`); names a settings file it cannot read. |
| `aterus browser setup` | One-time Linux host setup (AppArmor sandbox profile, libraries, fonts) for the headless preview browser.   |
| `aterus browser open`  | Open a URL in the thread's built-in browser or the default browser; Linux terminals use it as `BROWSER`.   |
| `aterus trace summary` | Summarize local server trace latency and errors (`--since 30m`, `--limit 50`).                             |
| `aterus triage`        | Launch Claude Code, Codex, or Antigravity in your terminal with the Aterus triage playbook.                |
| `aterus feedback`      | Send or inspect agent feedback reports (`list [--json]`, `--kind`, `--subject`, `--expected`, `--actual`). |
