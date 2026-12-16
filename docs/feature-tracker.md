# Aterus feature tracker (Phases 7–15)

This file is the single place to track the revamp's UX fixes (Phases 7–10) and Features 1–4 (Phases 11–15) from research through implementation. The research notes stay local, outside the repository (`.artifacts/research/ux-research.md` and `feature-research.md`). The source keys (C@, O@, G@, P@, GL@, CC, K, BCD) are defined at the top of that file. All are pinned to a commit SHA, a tag, or a docs page with its fetch date (2026-12-10).

**Status values:**
- **researched**: looked at, but the source is incomplete.
- **verified**: confirmed in a pinned source.
- **rejected**: not doing it (the reason is in Notes).
- **planned**: chosen and scheduled into a phase.
- **in review**: built and tested; its pull request is waiting for review.
- **done**: merged into main.

**Cost.** Every row is free. Anything that would cost money is rejected and marked **REJECTED-COST**.

Last updated: 2026-12-10 (Batch 2 merged; Phase 16 in review; Batch 3 decisions C1–C4 made).

## Phases 7–10: UX fixes

| ID | Phase | Item | Status | Notes |
|---|---|---|---|---|
| R1 | 7 | A network failure is not a sign-out: `api()` maps a failed fetch or a non-JSON reply to `UNREACHABLE` | in review | A 401 still signs out |
| R2 | 7 | "Can't reach your computer" screen at start, with causes, backoff and Retry now | in review | 401/403 still show pairing. e2e: offline reload |
| R3 | 7 | Sliding cookie renewal (at most once a day, 30-day idle limit kept), 90-day cap from pairing | in review | Never on a failed or signed-out request. Contract tests |
| S3 | 7 | Ended-session card: plain end text, "Start a new session like this", Back to sessions | in review | Live views get no "start again" |
| E1 | 7 | The sign-in session is labelled and leads back to the session that needed it | in review | |
| P2 | 7 | Phone waiting screen: only this step, "Code expires in m:ss", Start again | in review | The countdown is kept out of the live region |
| R4 | 7 | Devices checks for a request every 1 s while a QR code or request is out, else every 3 s | in review | |
| T1 | 8 | One-row phone header with a ⋯ menu (Files, Copy text, Handoff, text size, End session); one-time "going back" tip; F6 hint desktop only | in review | |
| T2 | 8 | Key bar as data per agent: two rows of six 44 px keys; ⋯ sheet with 1↵ 2↵ 3↵, Ctrl+D, Ctrl+Z, PgUp, PgDn, /, Handoff and legacy OpenCode keys; hidden for a hardware keyboard on touch devices | in review | `js/keys.js` |
| T3 | 8 | A− / A+ and pinch for text size (12–16 px), remembered per device | in review | |
| T4 | 8 | Copy text sheet: last 500 lines, Copy all | in review | Never leaves the device |
| T5 | 8 | Growing textarea composer, "Message the agent…", Enter sends, multi-line as one message | in review | Bracketed paste only when the agent enables it |
| A1 | 8 | Session end announced to screen readers | in review | "Needs you" announcements are N1 (Phase 9) |
| N1 | 9 | "Needs you" from approval questions verified at pinned commits (Codex `approval_overlay.rs`, Gemini `ToolConfirmationMessage.tsx`, OpenCode `permission.tsx`); amber row and chip, nav dot, "(N)" title, app badge, one polite announcement per question | in review | Claude Code, Kiro and Pi are never flagged (no public wording or no prompt). The yes/no flag is the only thing sent. The optional sound is not built (off by default in the research; can be added later). Hooks stay in Phase 12 |
| S1 | 9 | Compact rows grouped Needs you / Running / Finished (collapsed after 5), relative time, compact phone header | in review | |
| S2 | 9 | Rename (any device), archive and restore (ended only), delete (owner, archived only, removes the saved output, never project files); bounded `/api/state` with `GET /api/sessions` paging; title search above 10 sessions | in review | Search runs on the device. Contract tests: `SessionListContract` |
| F1 | 9 | Files: Download and Insert path named per file, a preview header with Close, a styled upload button with the 4 MiB limit, Insert path into message | in review | A plain relative path (F1-01). `@` mentions come with Feature 1 |
| A2 | 9 | Download links named for their file | in review | The Settings hit areas are P4 (Phase 10) |
| A3 | 9 | Preview labelled "Preview of <path>" | in review | |
| SP1 | 10 | Shell files sent gzipped when the browser accepts it, with an ETag and `Cache-Control: no-cache` (304 on a match); every API answer stays `no-store`; the service worker serves the shell cache-first from a cache named by the digest of every shell file | in review | `scripts/shell-digest.cjs` keeps the name in step; the update toast asks before a new shell takes over. Contract tests: `AssetContract` |
| SP2 | 10 | Quiet when hidden: the state poll slows to 30 s, terminal output and the Devices pairing poll stop, and both catch up when the page is shown | in review | Free: no server, push or paid service |
| W1 | 10 | Gatekeeper steps for macOS 15 and later: System Settings → Privacy & Security → Open Anyway (no Control-click) | in review | Sources: developer.apple.com/news/?id=saqachfa, support.apple.com/en-us/102445. No notarization (paid Apple account) |
| W2 | 10 | Install page download button with the size and SHA-256 read from `published.json` | in review | |
| W3 | 10 | The aterus↗ logo on the site pages | in review | |
| P1 | 10 | A new pairing request is announced politely and brings the code step into view, unless the owner is typing in a field | in review | |
| P3 | 10 | Sidebar lists installed agents only, then "N more agents you can install →" to Help | in review | New session still shows every agent |
| P4 | 10 | Settings: each label is the whole row, at least 44 px | in review | |
| OpenCode chip | 10 | A neutral "Untested version" chip for OpenCode above major version 1, in the sidebar and New session | in review | A note, not an error: the session still starts |
| WSL | 10 | Windows: WSL is the main path in the install page and README; native Windows is marked experimental | in review | learn.microsoft.com/windows/wsl/install |

## Feature 1: file references (names only)

| ID | Feature | Item | Status | Source link | Decision needed | Notes |
|---|---|---|---|---|---|---|
| F1-01 | F1 | M1: insert a plain relative path (default, all agents) | in review | C@codex-rs/tui/src/bottom_pane/chat_composer.rs#L2931-L2941 | n | Phase 11. Plain relative path, quoted with "…" when it has spaces; a folder ends with /; always a trailing space |
| F1-02 | F1 | M2: `@` mention, Claude Code (reads content) | in review | CC common-workflows.md | y (D1 per-agent toggle) | Phase 11. Opt-in in Settings. A path with spaces stays plain (quoting unverified) |
| F1-03 | F1 | M2: `@` mention, Gemini (`read_many_files`; backslash spaces) | in review | G@docs/reference/commands.md#L523-L550 | y | Phase 11. Opt-in. `@` with backslash-escaped spaces, trailing space |
| F1-04 | F1 | M2: `@` mention, Kiro (`@./path`, `@"…"`, ≤250 KB) | in review | K chat/file-references | y | Phase 11. Opt-in. `@./path`, `@"./path"` for spaces |
| F1-05 | F1 | M2: `@` mention, OpenCode v2 | rejected | O@packages/tui/src/component/prompt/autocomplete.tsx#L258-L287 | n | Typed `@` stays plain text, so mention mode adds nothing |
| F1-06 | F1 | M2: `@` mention, Pi | researched | P@packages/tui/src/autocomplete.ts#L129-L143 | n | Interactive expansion UNVERIFIED, so plain path only until verified |
| F1-07 | F1 | M3: drive the TUI's own picker with keystrokes | rejected | — | n | Timing-dependent and fragile |
| F1-08 | F1 | `GET /api/refs` (device), names + kind only, pinned fds, O_NOFOLLOW | in review | `host/hub.py:304` (list_folders) | n | Phase 11. `hub.list_refs`: pinned fds, O_NOFOLLOW, folders first, 200 per page, names + kind only |
| F1-09 | F1 | `GET /api/refs/search` (device), bounded walk + deadline | in review | — | n | Phase 11. `hub.search_refs`: 300 folders / 10,000 entries / 1.5 s / 50 hits, `partial`; 2–100 characters (`INVALID_QUERY`) |
| F1-10 | F1 | Sensitive-name deny-list (`*.pem`, `id_rsa*`, …) | in review | — | y (D1-1) | Phase 11. Default deny-list (D1-1): *.pem, *.key, *.p12, *.pfx, *.jks, *.keystore, *.kdbx, id_rsa*, id_dsa*, id_ecdsa*, id_ed25519*, credentials*, secrets.*. The optional user patterns are not built (D1-1: the default is enough) |
| F1-11 | F1 | HMAC-bound paging cursor | in review | — | n | Phase 11. HMAC-SHA256 over session, folder and offset, keyed per process; `INVALID_CURSOR` otherwise |
| F1-12 | F1 | Contract, fixture and e2e tests (360/390, VoiceOver roles, axe) | in review | — | n | Phase 11. `RefsContract`, `test_refs.cjs`, e2e "file references" at 1440/390/360 light and dark with axe. The picker is a list of buttons (native roles), not a listbox |

## Feature 2: continue laptop sessions

| ID | Feature | Item | Status | Source link | Decision needed | Notes |
|---|---|---|---|---|---|---|
| F2-01 | F2 | Method A: OpenCode `session list --format json` | in review | O@packages/cli/src/commands/handlers/session/list.ts#L33-L45 | n | Already used by Aterus. Titles are dropped before they reach a phone (D2-1); ids and times only |
| F2-02 | F2 | Method A: Kiro `--list-sessions` | in review | K chat/session-management | n | Kept as it was: the existing help-gated check, ids only |
| F2-03 | F2 | Method B: Claude metadata scan (file names + mtime only) | in review | CC sessions.md ("internal… changes between versions") | y (D2-3) | Phase 14: `.claude/projects/<folder>/<uuid>.jsonl` names and times only; nothing inside a file is read. Fails closed (empty list) on any other layout |
| F2-04 | F2 | Method B: Codex first line (`SessionMeta`) + `session_index.jsonl` names | in review | C@codex-rs/rollout/src/list.rs#L72-L85; C@codex-rs/rollout/src/session_index.rs#L23-L31 | y (D2-3) | Phase 14: first line only (64 KB cap, no links, regular files), at most 300 read of 3000 listed; `thread_name` only from the index, previews ignored. A changed format says so instead of guessing |
| F2-05 | F2 | Method B: Pi documented header line | in review | P@packages/coding-agent/docs/session-format.md#L3-L30 | y (D2-3) | Phase 14: header line v1–3 only; other versions are counted as unknown |
| F2-06 | F2 | Method B: Gemini file names only, or "resume latest" | in review | G@packages/core/src/services/chatRecordingService.ts#L831-L837 | y (D2-3) | Phase 14: "Latest session in this folder" (`--resume latest`) only. Mapping file names to full ids was not built: the files hold only part of the id |
| F2-07 | F2 | Method C: parse transcripts for titles | rejected | — | n | Reads conversation content |
| F2-08 | F2 | Method D: `gemini --list-sessions` | rejected | G@packages/cli/src/utils/sessions.ts#L20-L22 | n | Plain text, and it **may run a model call on your account** (cost to you) |
| F2-09 | F2 | Show AI or first-prompt titles | researched | CC sessions.md; O@…/title.ts#L37-L42 | y (D2-1) | Off by default (conversation content) |
| F2-10 | F2 | Resume flags: Claude `--resume`/`--fork-session` | in review | CC cli-reference.md | n | Phase 14: `--fork-session` is added only when the installed `--help` lists it |
| F2-11 | F2 | Resume: `codex resume` / `codex fork` | in review | C@codex-rs/cli/src/main.rs#L203-L228, #L354-L371 | n | Phase 14: `codex fork <id>` for a copy; each subcommand's own `--help` must name `SESSION_ID` |
| F2-12 | F2 | Resume: OpenCode `-s`/`-c` | in review | O@packages/cli/src/commands/commands.ts#L82-L91 | n | Already supported; the id must now be one OpenCode lists for this folder |
| F2-13 | F2 | Resume: Gemini `--resume` | in review | G@packages/cli/src/config/config.ts#L415-L468 | n | No copy: asking for one is refused |
| F2-14 | F2 | Resume: Pi `--session` / `--fork` | in review | P@packages/coding-agent/src/cli/args.ts#L355-L366 | n | Phase 14: `--fork <id>` for a copy |
| F2-15 | F2 | Resume: Kiro `--resume-id` | in review | K chat/session-management | n | Already supported; the id must now be one Kiro lists for this folder |
| F2-16 | F2 | Two writers: Codex refuses (writer lock) | in review | C@codex-rs/rollout/src/writer_lock.rs#L78-L84 | n | Phase 14: the text "already has an active writer" is the stable code `NATIVE_SESSION_BUSY`, with fixed text |
| F2-17 | F2 | Two writers: Kiro 3.6+ refuses | verified | K chat/session-management | n | Not built in phase 14. Kiro's refusal wording is not in a public source, so no pattern was added (N1: verified patterns only). Kiro still refuses on its own; its output shows as usual |
| F2-18 | F2 | Two writers: Claude loses messages, so fork | in review | CC sessions.md | y (D2-2) | Phase 14: a copy if written in the last 24 h or open on the computer; the person is told when Aterus chose the copy |
| F2-19 | F2 | Two writers: Gemini/Pi have no lock | in review | G@…/chatRecordingService.ts#L971; P@packages/coding-agent/src/core/session-manager.ts#L1216 | n | Phase 14: Pi continues a copy and Gemini is refused (`NATIVE_SESSION_ACTIVE`) while the original looks open |
| F2-20 | F2 | Join the original process: OpenCode v2 shared server | researched | O@packages/cli/src/commands/commands.ts#L15-L28 | n | Not built in phase 14. Joining the live OpenCode process needs a fake-server test against OpenCode v2; left for later |
| F2-21 | F2 | Join the original process: Claude background `claude attach` | researched | CC sessions.md | n | Later. Background sessions only |
| F2-22 | F2 | Join the original process: Codex `--remote` | researched | C@codex-rs/cli/src/main.rs#L965-L970 | n | A second client joining is UNVERIFIED |
| F2-23 | F2 | **Existing live attach broken on OpenCode v2** (`attach` removed?) | researched | O@packages/cli/src/commands/commands.ts | n | Not built in phase 14. UNVERIFIED and not changed: the existing `attach` help check still refuses cleanly on a version without it |
| F2-24 | F2 | Aterus duplicate lock + "looks active" guard | in review | — | n | Phase 14: one Aterus session per earlier session (`NATIVE_SESSION_OPEN`); "open on the computer" is written in the last 2 minutes, or a same-user process of that agent in that folder (`ps` names, then `/proc` or `lsof` working folder; never arguments). Gemini runs as `node`, so only the 2-minute check applies to it |
| F2-25 | F2 | Tests: synthetic stores, fake agents echo argv | in review | — | n | Phase 14: `test_native_sessions.py` (synthetic stores in a temp HOME), view and contract tests, and an e2e test with fake Claude/Codex that print the arguments they got |

## Feature 3: portable context JSON

| ID | Feature | Item | Status | Source link | Decision needed | Notes |
|---|---|---|---|---|---|---|
| F3-01 | F3 | Method (a): the agent writes the summary | in review | — | n | Phase 15: "Ask this agent to add its reasons" puts a fixed prompt in the composer; the person sends it. The agent writes `aterus-context/<draft>.json`, read only through the session folder with no links followed and capped at 256 KB. Uses the person's own agent tokens (no Aterus cost) |
| F3-02 | F3 | Method (b): native session data as the base | rejected | CC sessions.md L273; C@codex-rs/history/src/lib.rs#L701-L708 | n | Internal formats. Pi v3 / `opencode export --sanitize` maybe later |
| F3-03 | F3 | Method (c): Aterus transcript skeleton | in review | `host/routes.py:371` (handoff) | n | Phase 15: the base. Last 3,000 characters of output (escape codes removed), lines typed while running, names of files changed since the start (same bounded walk as + File) |
| F3-04 | F3 | Method (d): mix (c)+(a) | in review | — | n | Phase 15: built. Only goal, state, decisions, open tasks and next steps are taken from the agent |
| F3-05 | F3 | Schema `aterus.context` v1 + JSON Schema file | in review | https://agents.md (no interchange standard exists) | n | Phase 15: `host/schemas/aterus.context.v1.json`. Unknown fields are dropped. Any other schema or version is refused (`CONTEXT_INVALID`). Strings ≤4,000 characters, lists ≤200, depth ≤6 |
| F3-06 | F3 | Context control: sections, budget at 3 characters/token, trim order | in review | help.openai.com/en/articles/4936856; platform.claude.com glossary | n | Phase 15: six section toggles and four sizes (2k/4k/8k/16k), estimated at 3 characters per token. Trimmed in order: oldest commands, oldest files, then decisions' reasons |
| F3-07 | F3 | Secret redaction from gitleaks rules (MIT) | in review | GL@config/gitleaks.toml; GL@LICENSE | n | Phase 15: 16 rules adapted from `config/gitleaks.toml` at commit 5f6ec56c, with the rule ids as names; MIT license in `host/vendor/gitleaks-LICENSE.txt` and THIRD_PARTY_NOTICES. Also redacted: secret-looking name=value pairs, URL credentials, `Authorization:` values and absolute paths (session folder → relative, home → `~`, others → `[path]`) |
| F3-08 | F3 | Vendor-confirmed prefixes: GitHub, AWS, Slack, Stripe | in review | github.blog 2021-04-05; AWS IAM identifiers; Slack tokens; Stripe keys | n | Covered by the same rules; the test corpus builds each token at run time |
| F3-09 | F3 | Import: workspace file + loader prompt | in review | per-agent context docs (research §3) | y (D3-1) | Phase 15: writes `aterus-context/<date>-<goal>-<random>.json` (0600, no links) and puts the loader prompt in the composer. If the folder's `.gitignore` does not mention it, a .gitignore line is suggested; Aterus never edits that file (D3-1) |
| F3-10 | F3 | Import: inline first prompt | in review | — | n | Phase 15: "Send it in the first message", only up to 4,000 tokens |
| F3-11 | F3 | Import: edit AGENTS.md or CLAUDE.md | rejected | — | n | Edits your files |
| F3-12 | F3 | Import: `opencode import` | researched | O@services/site/src/docs/v1/content/cli.mdx#L496-L502 | n | Cross-version compatibility UNVERIFIED |
| F3-13 | F3 | Storage in the data dir, 0600, 256 KB cap, last 20 | in review | — | n | Phase 15: `<data>/contexts/<id>.json`, 0600 in a 0700 folder, 256 KB cap, newest 20 per session; removed with the session |
| F3-14 | F3 | Phone download of the context | in review | — | y (D3-2) | Phase 15: any paired device can download (D3-2); delete is owner only (`/api/context/delete`) |
| F3-15 | F3 | `CONTEXT LOADED:` confirmation marker | in review | — | n | Phase 15: the agent's `CONTEXT LOADED: …` marks the session "Context loaded ✓". The echoed prompt does not count. "Not confirmed" after 3 minutes |
| F3-16 | F3 | Tests: redaction corpus, schema, budget, fake-agent loader | in review | — | n | Phase 15: `test_context.py` (redaction corpus, schema, budget, store, project copy), contract tests (routes and access), `test_context.cjs` and an e2e flow where a fake agent writes a made-up token |

## Feature 4: notification when an agent asks

| ID | Feature | Item | Status | Source link | Decision needed | Notes |
|---|---|---|---|---|---|---|
| F4-01 | F4 | Detection (a): Codex prompt text | in review | C@codex-rs/tui/src/bottom_pane/approval_overlay.rs#L298, #L319, #L323 | n | Phase 9 patterns, kept as the fallback in Phase 12 |
| F4-02 | F4 | Detection (a): Gemini prompt text | in review | G@packages/cli/src/ui/components/messages/ToolConfirmationMessage.tsx#L696, #L831, #L893 | n | Phase 9 patterns, kept as the fallback in Phase 12 |
| F4-03 | F4 | Detection (a): OpenCode "Permission required" | in review | O@packages/tui/src/routes/session/permission.tsx#L219 | n | Phase 9 pattern, kept as the fallback in Phase 12 |
| F4-04 | F4 | Detection (a): Claude prompt text | researched | — | n | UNVERIFIED (closed source), so no pattern |
| F4-05 | F4 | Detection (a): Kiro prompt text | researched | — | n | UNVERIFIED, so no pattern |
| F4-06 | F4 | Detection (b1): Codex OSC 9 via `-c tui.notification_*` per run | in review | C@codex-rs/config/src/types.rs#L787-L877; C@codex-rs/tui/src/tui.rs#L849 | y (D4-3) | Phase 12. Opt-in (D4-3). `-c tui.notifications=["approval-requested","async-question","plan-mode-prompt"]`, `notification_method="osc9"`, `notification_condition="always"`; agent-turn-complete is left out. The method and condition values and the exact bytes come from a summary of the pinned source, not a verbatim read: **check once with a real Codex**. Added only when `--help` lists `-c` |
| F4-07 | F4 | Detection (b1): Gemini BEL/OSC via `GEMINI_CLI_SYSTEM_DEFAULTS_PATH` | in review | G@packages/cli/src/utils/terminalNotifications.ts#L16-L18; G@packages/cli/src/config/settings.ts#L125 | y (D4-3) | Phase 12. Opt-in. A 0600 defaults file with `general.enableNotifications` and `notificationMethod: osc9`; only "Gemini CLI needs your attention" counts, never "session complete". Skipped if you already set the variable |
| F4-08 | F4 | Detection (b1): OpenCode built-in notifications | researched | O@packages/tui/src/feature-plugins/system/notifications.ts#L58-L65 | n | Escape type and per-run enabling UNVERIFIED |
| F4-09 | F4 | Detection (b1/b2): Pi `-e` extension (OSC 777) | planned | P@packages/coding-agent/examples/extensions/notify.ts#L26-L54; P@packages/coding-agent/src/cli/args.ts#L90-L91 | y (D4-3) | Not built in Phase 12: the verified Pi example notifies when a turn settles, which is not a question. Revisit if Pi gains a question event |
| F4-10 | F4 | Detection (b2): Claude `--settings` hooks (PermissionRequest, AskUserQuestion, Stop) | in review | CC cli-reference.md L133; CC hooks.md | y (D4-3) | Phase 12. Opt-in. `--settings` file with `PermissionRequest` and `PreToolUse[AskUserQuestion]` hooks; `Stop` left out (a finished turn is not a question). **Merge with your own hooks UNVERIFIED: check once with a real Claude.** Added only when `--help` lists `--settings` |
| F4-11 | F4 | Detection (b2): Codex `notify` | rejected | C@codex-rs/hooks/src/legacy_notify.rs#L18-L30 | n | Fires on turn-complete only, not on approvals |
| F4-12 | F4 | Detection (b2): Kiro hooks | researched | kiro.dev/docs/hooks/types | n | No per-run setup, so not used |
| F4-13 | F4 | Detection (b3): edit agent config files | rejected | — | n | Forbidden (config edits) |
| F4-14 | F4 | Hook transport = append to a per-session file (no network listener) | in review | — | n | Phase 12. `<data>/signals/<sid>.events` (0600, folder 0700), env `ATERUS_SIGNAL_FILE`; lines `permission` or `question` only, 4 KB per read; removed when the session ends and at start-up |
| F4-15 | F4 | Attention state machine, one alert per episode | in review | — | n | Phase 12. Memory only: idle → asking on a signal, back on any input or when the session ends; an episode number per question (for Phase 13 push) |
| F4-16 | F4 | Web Push on iPhone Home Screen PWA, iOS 16.4+ | in review | webkit.org/blog/13878; BCD api/PushManager.json#L146 | n | **Free, no Apple Developer account**. Phase 13: Settings → Notifications on this device; Safari outside the Home Screen app says where it works |
| F4-17 | F4 | Apple Developer Program | rejected | webkit.org/blog/13878 ("You do not need to be a member") | n | **REJECTED-COST** (and not needed) |
| F4-18 | F4 | Third-party push relays (OneSignal and similar) | rejected | — | n | **REJECTED-COST** / privacy |
| F4-19 | F4 | Firebase project for Chrome | rejected | firebase.google.com/pricing | n | Free ("No-cost") but not needed for VAPID (inference). Avoids an account |
| F4-20 | F4 | iOS notification action buttons / vibrate | rejected | BCD api/ServiceWorkerRegistration.json#L528; api/Navigator.json#L5895 | n | Not supported on iOS |
| F4-21 | F4 | Answer from a notification (buttons / inline reply) | rejected | WHATWG Notifications (no text action) | n | Not on iOS. Stale or accidental approve risk. Tap opens the app |
| F4-22 | F4 | Tap → session: SW `openWindow` + page-side `/api/attention` jump | in review | WebKit bugs 282935, 263687 | n | Phase 13: an open window gets a message and jumps once visible (the one waiting session, else the tapped one, else the list); a closed one opens `/#/sessions/<id>` with the id checked |
| F4-23 | F4 | Declarative Web Push (iOS 18.4+) | researched | webkit.org/blog/16535; WebKit bug 319860 | n | Later. Coalescing bug |
| F4-24 | F4 | Badging API (`setAppBadge`) on iOS | in review | BCD api/Navigator.json#L5153 | n | Badge since Phase 9; signals feed it too |
| F4-25 | F4 | Crypto option A: system `openssl` + Python GHASH/HKDF | rejected | local LibreSSL 3.3.6 check (GCM CLI unsupported, CTR/ECDH/ECDSA OK); RFC 8291 | n | Not chosen (D4-1) |
| F4-26 | F4 | Crypto option B: pure-Python EC/AES | rejected | python-ecdsa README (side channels) | n | Too much crypto to own |
| F4-27 | F4 | Crypto option C: `cryptography` package | in review | pywebpush pyproject.toml#L26-L31 | n | D4-1: `host/requirements-push.txt` pins cryptography 51.0.1, cffi 2.1.1, pycparser 3.12 by SHA-256; bundled in the desktop app (build refuses without it); Docker installs wheels at build time and keeps `--network none`; a source install without it shows push as off. Licenses in `host/vendor/push-licenses/` and THIRD_PARTY_NOTICES |
| F4-28 | F4 | Push endpoint allowlist + SSRF guards | in review | RFC 8030 §8; MDN PushSubscription/endpoint | n | Apple, FCM, Mozilla and WNS hosts only; HTTPS on 443; every resolved address public, connection pinned to it; no redirects; 5 s timeouts; 4 KB answer cap |
| F4-29 | F4 | Payload: generic text by default; question text opt-in | in review | RFC 8291 (encrypted) | y (D4-2) | Generic "A session needs you." by default; opt-in shows agent and session name. The question text itself is never kept or sent (stricter than planned) |
| F4-30 | F4 | One subscription per device; removed on revoke, expiry or 410 | in review | Apple docs (410); BCD pushsubscriptionchange (iOS false) | n | Also removed on sign-out and 404; one per endpoint too; sent again at each launch when turned on here |
| F4-31 | F4 | Quiet hours, rate limits, Topic replace, Urgency high | in review | RFC 8030 §5.3-5.4 | n | 1 per question, 1 per session per 2 min, 20 per device per hour, 3 tests per hour; Topic is a keyed hash per session; TTL 3600 |
| F4-32 | F4 | iOS subscription after remove / re-add | researched | — (third-party only) | n | UNVERIFIED. Covered by upsert-on-launch |
| F4-33 | F4 | Tests: RFC vectors, fake push service, fake agent, Chromium e2e, your manual iPhone test | in review | RFC 8291 App. A | n | RFC 8291 Appendix A vector, VAPID verify, local fake push service, hub rules, contract, SW contract, Chromium e2e with recorded alerts; iPhone test is yours |

## Phases 11–15 (planned; they start after Phases 7–10 are merged)

| Phase | Rows | Status |
|---|---|---|
| 11 · File references | F1-01, F1-02…F1-04 (opt-in), F1-08…F1-12 | in review |
| 12 · "Needs you" signal (in-app) | F4-01…F4-03, F4-06, F4-07, F4-09, F4-10, F4-14, F4-15, F4-22 (page part), F4-24 | in review (F4-09 not built, see its row) |
| 13 · Push to iPhone | F4-16, F4-22 (tap), F4-27, F4-28…F4-31, F4-33 | in review |
| 14 · Continue laptop sessions | F2-01…F2-06, F2-10…F2-20, F2-23…F2-25 | in review |
| 15 · Portable context | F3-01, F3-03…F3-10, F3-13…F3-16 | in review |

## Batch 3: workspaces, then the connection

The research and plan for a fixed app address with an end-to-end encrypted relay is in [design/batch-3-connection.md](design/batch-3-connection.md). Decisions C1–C4 are recorded below. Paid options are marked REJECTED-COST there.

| Phase | Scope | Status |
|---|---|---|
| 16 · Workspace picker | Owner-managed allowed folders; each session bounded to its own workspace; phones pick by name only | in review |
| 17 · E2E in today's tunnel | Key exchange at pairing; encrypted framing between host and app, tested over the current quick tunnel | planned |
| 18 · Relay | Your own free Cloudflare Worker + Durable Object relay, guided setup, shell digest checks | planned |
| 19 · Moving phones and push | Re-add flow, push at the fixed address, fallback switch | planned |
| 20 · Tailscale Funnel guide | Documented "bring your own fixed address" path | planned |

### Phase 16 rows

| ID | Item | Status | Notes |
|---|---|---|---|
| W-01 | Workspaces page on the owner computer: add with the system folder dialog (macOS `osascript`, Linux `zenity`) or a typed path; pin; remove after a confirmation | in review | Adding is refused unless the request comes from a browser on the computer itself. No folder dialog on Windows: the path is typed |
| W-02 | Refused folders: the home folder and folders above it, system folders, hidden folders, links, the Aterus data folder (inside or holding it) | in review | Fixed messages that never repeat the path |
| W-03 | The folder Aterus started with is always listed and cannot be removed | in review | Change it in the desktop app, as before |
| W-04 | Each session stores its own workspace; files, folders, + File, uploads and context stay inside it through a descriptor opened without following links | in review | Sessions from before Phase 16 belong to the starting folder |
| W-05 | Phones get workspace ids and names, and each session's project and folder; never a path | in review | The owner computer also gets paths |
| W-06 | New session: project cards (pinned, then recently used) with search; the folder picker browses the chosen project | in review | A typed path stays on the owner computer only |
| W-07 | Top bar shows this device's current project; tap to switch. Running sessions keep their folder | in review | Stored on the device only |
| W-08 | Removing a folder is refused while a session runs there; ended sessions there are hidden until it is added again | in review | Nothing in the folder is touched |

## Decisions (made 2026-12-10)

| ID | Question | Decision |
|---|---|---|
| D4-1 | Push crypto | The `cryptography` package, exact-pinned with hashes, bundled in the desktop build; a hash-checked wheel in the Docker suite |
| D4-2 | Question text on the lock screen? | Off by default |
| D4-3 | Per-run agent flags/env? | Only for agents you turned on, shown in the UI |
| D2-1 | Show AI or first-prompt titles? | Hide (id, time and folder only) |
| D2-2 | Claude `--fork-session`? | Always fork if the original ran in the last 24 h |
| D2-3 | Phones may list laptop sessions? | Yes, metadata only, and resume them |
| D3-1 | Write `aterus-context/*.json` into the project? | Yes; warn that it may contain code and suggest `.gitignore` (Aterus never edits it) |
| D3-2 | Phones may download contexts? | Yes, redacted |
| D1-1 | Custom "hide names" setting? | The default deny-list for now |
| C1 | Where the relay runs | Your own free Cloudflare account (Worker + Durable Object). Tailscale Funnel stays an optional alternative |
| C2 | The relay serves the app code | Accepted, made stronger: the Mac signs each app build; the service worker refuses any update not signed by that key; plus the hourly digest check. The Cloudflare account must use two-factor sign-in |
| C3 | Quick tunnel after a fixed address exists | Kept as a fallback, off by default |
| C4 | Key agreement curve | P-256 everywhere |
| UX | R3, N1, S2, T2, W3, notarization, Windows, snippets | Defaults: sliding renewal with a 90-day cap; in-app "Needs you" first; delete is owner-only; T2 keys as planned; the aterus↗ logo; no notarization; WSL is the main Windows path; snippets later |
