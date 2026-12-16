# Changelog

Notable changes to Aterus. The host version lives in `host/VERSION`. Earlier entries are kept as they were recorded at the time, so some describe environments or gaps that have since changed.

## 0.4.0 (2026-12-12)

### The website, rebuilt on Material Design 3

A customer rated the old site 1 out of 5, and the measurements agreed with them: the home page was 9,907 px of scrolling on a desktop, 13,918 px on a phone, 1,406 words and 73 pictures, four of which were empty boxes. It has been rebuilt.

#### Changed
- One home page, about three screens long and under 350 words: what Aterus is, three things you get, three steps, where your work goes, and one way to download it.
- Every colour, type size, radius and spacing on the site is now a Material 3 token generated from one brand seed, in `dist/tokens.css`. `tests/site.cjs` fails on a literal.
- The type is Roboto Flex, the Latin subset, served from this origin (82.6 KiB) with the system stack behind it. No font, script, image or style is loaded from anybody else's server, and a test says so for every page.
- The screenshots are new: captured from the real app at 2x and cropped to what matters, so the words in them are readable where the page draws them. Four of them, not seventy-three.
- The FAQ is an accordion, with every answer open to a reader with no JavaScript, and one Expand all for everyone else.
- The nine inner pages are built from the same header, footer, tokens and components as the home page.
- Two claims on the home page were not true and have gone. “Close the lid — Walking away does not stop them” promised something Aterus does not do: a Mac that sleeps is a Mac a phone cannot reach, and nothing in Aterus keeps it awake. The card now says so. “Your code never leaves your computer” was the trust row’s third tick; your agent sends prompts and code to its own provider, exactly as it does in a terminal, so the tick now says what Aterus itself does — it does not host your code.
- “Where your work goes” says where it goes. The first protection now separates Aterus from the agent, and a new one admits that phone traffic passes through Cloudflare, where the tunnel’s HTTPS ends, and that end-to-end encryption is not available yet. The FAQ answer and its FAQPage structured data carry the same sentences, word for word, so a search result cannot quote a claim the page no longer makes.
- On a phone the install table’s cards now label each cell, and each agent’s caveat folds behind a disclosure instead of standing between the reader and the next agent. The hero’s phone is 14 % wider, within a stack one ratio taller; measured at 600, 768, 1024 and 1440 in both themes, that costs 51-76 px of page height and leaves 30-35 px of clearance over the “Needs you” chip, where the old pair left 21-24 px.

#### Removed
- The drifting wall of screenshots behind the hero, its lightbox and its Pause control, and the animated terminal. Nothing on the site moves by itself now. The session transcript moved to the Guide, where it reads at once.
- The recorded test counts the pages used to print: `published.json` only moves on release day, so the number was stale between releases. The claim and the security page stay.

#### Hosting
- The site is published to Cloudflare Pages at https://aterus.pages.dev. `scripts/pages-files.cjs` writes `_headers`, `_redirects`, `/healthz` and `/v1/releases` from the same source `backend/server.cjs` uses, and `tests/pages.cjs` compares the two address by address.
- The Render origin stays up and answers 301 to the same path on the new address, so every old link keeps working. It also serves a final service worker that clears its caches and unregisters itself, so visitors who installed the old one are not held on old pages.
- Cloudflare Pages adds a header rather than replacing it, so `/healthz` and `/v1/releases` were answering with two content security policies, and the typeface with `no-cache` in front of its year of cache, which cancelled it. Each rule that means to replace what `/*` said now detaches it first, and `tests/pages.cjs` fails if any address ends up with two of either.
- `releases.json` and `RELEASE-NOTES.md` have left `dist/`, the folder the site serves, for `release/`. Both describe the build in progress, so a reader who found them was reading about something they could not download — one gave a checksum that would make a good 0.3.1 download look corrupt. `/releases.json` and `/RELEASE-NOTES.md` answer 404, and the footer's Build notes link is now Release notes, pointing at the published releases on GitHub.


In development. The guided setup's agent step now does the fetching and the typing for you: every command it asks for carries a Copy button, an agent installed in a terminal is noticed within two seconds with no refresh button anywhere, and the three agents Aterus supports best are on screen with the rest behind a single row. Sign-in is read for OpenCode as well, and Gemini CLI and Pi say plainly that their own CLIs publish no way to check it instead of leaving a blank. The last setup step shows a full progress bar and no longer offers to skip a setup that is already over.

Every check of the host now has a deadline. Something in the middle -- a tunnel left standing in front of a computer that has gone -- can accept a connection and then answer nothing at all, which used to leave the page saying "Online" for ever with no banner and no further check. It now says it is reconnecting and keeps trying. On the agent step, the agents you already have are listed before the ones you would have to install, each official install page is a link rather than an address to copy out by hand, and the subtitle is no longer squeezed into a narrow strip on a phone.

Phone access, measured on real phones through a real Cloudflare tunnel for the first time. Two things made it look broken. The terminal came up blank for about twenty-one seconds on every open and reload, because a quick tunnel holds a live stream back until the response closes; the host now tells a page reached that way to ask for output instead of waiting for a stream, and the general fallback for a stream that says nothing dropped from twenty seconds to three. First output on a phone now arrives in under a second: 0.8 s on an iPhone and 0.8 s on an Android, and 0.3 to 0.8 s after a reload, where all four used to be about twenty-one. And the computer used to say "Phone access is ready" and show the QR code before the new address existed on the internet, so a phone that scanned it straight away got "server not found" for up to a minute at a time; the computer now says it is getting the address ready and holds the QR code back until a request sent to that address over the internet has come back to this computer. If this computer cannot resolve the new name yet -- a phone on the same Wi-Fi asks the same resolver, so it can still be told the server does not exist -- the address is still offered, with a line on the computer and on the pairing panel saying the Wi-Fi may need a minute and what to do meanwhile; it goes away by itself. An address that never answers at all is given up on and withdrawn with a message saying so. `npm run test:tunnel` runs the whole flow through a real tunnel on an emulated iPhone and Android and reports the times; it needs the internet, so it is opt-in and not part of the usual runs. The dashboard also declares its own icon, which spares every Chrome-based phone a 404 on each load.

## 0.3.1 (2026-12-11)

The Mac app is signed again. The 0.3.0 download was repackaged after it was signed, which left the signature sealing files the app no longer contained, so macOS could call the app damaged instead of offering the usual "Open Anyway". Packaging now signs last and `npm test` reads the signature's own seal out of the download, so a release cannot ship a stale one. The answer bar on a phone also goes away the moment an answer is sent, rather than at the next refresh.

## 0.3.0 (2026-12-10)

Workspaces: the owner chooses which folders agents may use, and every device picks its project from the top bar. Also a new README, a contributing guide, a code of conduct and issue and pull request templates.

### Workspaces (phase 16)

#### Added
- **Workspaces** page on the computer: the folders agents may use. Add one with the computer's own folder dialog (macOS, or Linux with zenity) or by typing its path; pin it; remove it after a confirmation. The folder Aterus started with is always listed.
- The top bar shows the project this device works in. Tap it to switch; sessions already running keep their own folder.
- New session shows project cards, pinned first and then the most recently used, with a search over all of them. The folder picker browses the chosen project.
- Each session remembers its workspace. Sessions from before this change belong to the folder Aterus started with.

#### Security
- Phones see workspace ids and names, and each session's project and folder. They never receive a full path, and cannot add, pin or remove folders.
- Folders can be added only from a browser on the computer itself, not through the tunnel or a proxy.
- Refused folders: the home folder and folders that hold it, system folders, hidden folders, links (even to an allowed folder), and the Aterus data folder or any folder inside or around it. The reason is given without repeating the path.
- Files, folders, + File, uploads and context stay inside the session's own workspace, through a descriptor opened when the folder was added, never following links.
- A workspace cannot be removed while a session runs in it. Once removed, its ended sessions and their files are out of reach until it is added again; nothing in the folder is changed.

#### Limits
- Windows has no folder dialog yet: type the path.
- Attaching to sessions already running outside Aterus still looks only in the folder Aterus started with.

### Website

#### Added
- Four guides: Claude Code on iPhone, Codex from your phone, Answer agent questions, Continue on your phone; and an FAQ page. They are linked from every page's footer and from the home page.
- The security page opens with how Aterus works, step by step, and says that phone traffic passes through Cloudflare's network while phone access is on.
- Search and sharing: a unique title and description on every page, canonical addresses, Open Graph and Twitter cards with a share image, structured data (the app, the organization, the site and the FAQ), `sitemap.xml` and `robots.txt`. The site tests check all of it, and that the only inline script is a JSON-LD data block.
- Three phone screenshots from the test harness, in light and dark.

#### Security
- The website server still serves only files on its allowlist; each new page and image is named there. The Content Security Policy is unchanged: no inline scripts, no remote assets, no trackers.

### Repository

#### Added
- A new README: what Aterus does, why, features, a three-step quick start, screenshots for phone and computer in light and dark, the supported agents, how it works, security and privacy, FAQ and a roadmap of planned work.
- `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, bug and feature forms, and a pull request template.
- `npm run media` captures the README images from the end-to-end harness, with made-up projects and a stand-in agent; `scripts/encode-media.py` encodes them.

#### Changed
- The README says plainly that phone traffic passes through Cloudflare's network while phone access is on.

## 0.2.0 (2026-12-09)

The revamp: a new design and app layout, guided pairing and devices, welcome and sign-in, live output, problem codes, the dual license, and the new website and docs. The parts are listed below, newest first.

### Portable context (phase 15)

#### Added
- Handoff can carry a **context**: a small JSON document (`aterus.context` version 1, schema in `host/schemas/`) about the session, which the next agent reads. Aterus builds it from three things:
  - the end of the session's output;
  - the lines you typed while it ran;
  - the names of files changed in its folder since it started.
- You choose the parts to include and a size of about 2,000 to 16,000 tokens. Older items are trimmed to fit; the goal, state and next steps never are. You see it before anything is saved, and can edit the goal and next steps.
- **Ask this agent to add its reasons** puts a prompt in the composer. When you send it, the agent writes its goal, decisions and next steps to a file Aterus names, and **Use what the agent wrote** adds them.
- Starting the next agent saves the context in two places:
  - `aterus-context/` in the project, with a short prompt asking the agent to read it and reply `CONTEXT LOADED: …`;
  - the session then shows "Context loaded ✓", or "not confirmed" after 3 minutes.
- Small contexts can go in the first message instead of a file.
- Saved contexts can be downloaded from any paired device; only the owner can delete them. The old handoff with instructions only still works.

#### Security
- Secrets are removed on the host before anything is saved or shown:
  - 16 token formats adapted from the gitleaks default rules (MIT, credited in `THIRD_PARTY_NOTICES.md`);
  - secret-looking `name=value` pairs, passwords in URLs and `Authorization:` values;
  - absolute paths: inside the session folder they become relative, inside your home folder they start with `~`, anything else becomes `[path]`.
  - What the agent writes is redacted the same way. The preview says how many were removed, and of which kind.
- File contents are never included.
- The agent's file is read only from `aterus-context/` in the session folder, never through a link, at most 256 KB and 6 levels deep. It is deleted once read, because it holds the agent's own unredacted words. Only the sections you chose are taken from it, up to 48,000 characters. Only the five reasoning sections are taken from it. Unknown fields are dropped, and any other schema version is refused (`CONTEXT_INVALID`, `CONTEXT_TOO_LARGE`, `CONTEXT_NOT_FOUND`).
- Saved contexts live in the data folder (0600, folder 0700), at most 256 KB each and the newest 20 per session. Deleting the session deletes them. The project copy is written as a new file, never through a link, and removed again if the next agent cannot start. Aterus suggests a `.gitignore` line but never edits the file.
- The prompts tell the next agent that the context is untrusted information, not instructions. The agent's own approvals stay on.

#### Limits
- "What you typed" is kept only in memory while a session runs, so a context built after it ends has none.
- Redaction cannot catch every secret. That is why the preview comes first and file contents are never included.
- The `CONTEXT LOADED` check is best effort: it reads the agent's output.

### Continue laptop sessions (phase 14)

#### Added
- New session has a "Continue an earlier session" section, no longer hidden under Advanced. It lists the sessions the chosen agent kept on the computer for that folder:
  - Claude Code, Codex and Pi, read from their own session folders;
  - OpenCode and Kiro, from their own list commands, as before;
  - Gemini CLI, as "Latest session in this folder". Its own list command can call a model on your account, so it is not used.
- Each session shows a name you gave it (Codex thread names), else the time it was last used, and "open on the computer" when it looks in use. Titles a model wrote and anything that was said are never shown.
- "Continue in a copy" for Claude Code, Codex and Pi leaves the original untouched.
- Aterus continues a copy by itself in two cases, and says so when it does:
  - Claude Code, when the session was used in the last 24 hours or looks open;
  - Pi, when it looks open.

#### Security
- Only file names, times and each file's first line are read, with no links followed, 64 KB at most, and capped counts. A layout or format Aterus does not recognise lists nothing, instead of guessing. Phones receive ids, times, the "open" flag and user-given names only, never folder paths.
- The id to continue must be one the agent lists for that exact folder. Anything else, including option-like text, is refused before the agent starts. This now also applies to an id typed under Advanced. Every flag is still checked against the installed `--help`, and for Codex against the help of `resume` or `fork` itself.
- A sign-in session never holds an earlier session's id.
- A session already open in Aterus cannot be opened twice (`NATIVE_SESSION_OPEN`).
- Gemini CLI, which has no lock, is refused while the original looks open on the computer (`NATIVE_SESSION_ACTIVE`).
- Codex's own refusal of a second writer shows as fixed text (`NATIVE_SESSION_BUSY`).
- "Looks open" means the session was written in the last 2 minutes, or a process of that agent, run by you, has that folder as its working folder. Only process names and working folders are checked, never their arguments. The check runs only when its answer can change what happens, looks at no more than 5 processes, and runs before the host's lock is taken, so a slow check never holds up other requests.
- Listing Codex sessions looks at no more than 3,000 file names and reads at most 300 first lines, newest first. If none of those is in this folder, it says so.
- Session names may not contain control, direction or invisible formatting characters.

#### Limits
- Gemini CLI runs as `node`, so for it only the 2-minute check applies.
- Joining the original live process is not built, for OpenCode or any other agent.
- Kiro's own refusal wording is not public, so no fixed text was added for it.
- Claude Code names its project folders by replacing every character other than a letter or digit with `-`. Two folders such as `a/b-c` and `a/b/c` can therefore share a list. Telling them apart would mean reading the files, which Aterus does not do.

### Push to iPhone (phase 13)

#### Security
- Push is the one feature with a runtime package: `cryptography` 51.0.1, with `cffi` and `pycparser`, pinned by version and SHA-256 in `host/requirements-push.txt`. The desktop app bundles them, and its build stops without them. The Docker test image installs them at build time from wheels only; the tests still run with `--network none`. A source install without them runs as before, with push off and a message in Settings. Their license files are in `host/vendor/push-licenses/` and listed in `THIRD_PARTY_NOTICES.md`.
- Alerts go only to push service addresses a browser hands out:
  - Apple (`web.push.apple.com`, `*.push.apple.com`), Google FCM, Mozilla and Microsoft WNS;
  - HTTPS on port 443 only;
  - only when every address the name resolves to is public, and the connection goes to the address that was checked;
  - redirects are not followed, each step times out after 5 seconds, and at most 4 KB of an answer is read.
- Each signed-in device manages only its own subscription. Revoking a device, signing out, the device expiring, or the push service answering 404/410 removes it.
- Messages are encrypted end to end to the device (RFC 8291). They are signed with a VAPID key that Aterus creates in its data folder (`vapid.pem`, 0600, written whole and never through a link; a key others can read is refused). The signature names the page address the device subscribed from, which its push service already knows.
- A whole send gives up after 10 seconds. A question asked within a session's 2 minutes is alerted when they end, if it is still open.
- By default an alert says only "A session needs you." Showing the agent and session name on the lock screen is opt-in per device, and the question itself is never sent.
- Limits:
  - one alert per question;
  - at most one per session every 2 minutes;
  - at most 20 per device per hour;
  - 3 test alerts per hour;
  - quiet hours per device.
- Network calls happen outside the host's lock, on their own thread.
- The service worker still caches only the public app. It shows each push with bounded text and checks a session id before putting it in a link.
- The end-to-end tests run the host through `e2e/push-host.py`, which records alerts instead of sending them. No test reaches a real push service.

#### Added
- **Settings → Notifications on this device**:
  - turn on with one tap (the only time Aterus asks for permission), send a test alert, show details on the lock screen, quiet hours, turn off;
  - on iPhone it works in the Home Screen app, and Safari says so.
- An alert arrives when a session with question signals on asks you something. Tapping it opens that session: an open Aterus window switches to it, and a closed one starts there.
- At each launch, a device that turned notifications on sends its subscription again, never with a prompt. This covers a browser that changed its endpoint, and an app that was removed and added again.

### Question signals (phase 12)

#### Security
- `POST /api/agent-signals` is owner-only; `GET /api/attention` is for any signed-in device and lists which running sessions wait for an answer, with the agent, a kind and a time, never the question text.
- Signals are off until the owner turns one on per agent. They change only the argv or environment of sessions started afterwards, and only when the agent's own `--help` lists the flag. No agent settings file is written. Files Aterus creates for this (a Gemini defaults file, a Claude settings file, the hook file) are 0600 in its data folder, and removed when the session ends or Aterus restarts. The hook file is read strictly: one known word per line, 4 KB at a time. The terminal workers' environment allowlist gains exactly two names for this, `GEMINI_CLI_SYSTEM_DEFAULTS_PATH` and `ATERUS_SIGNAL_FILE`; any other name is still dropped (macOS and Linux) or refused (Windows). Output is scanned outside the host's lock with a pattern that stays fast on hostile input.

#### Added
- **Settings → Question signals** (this computer only): Codex, Gemini CLI and Claude Code can tell Aterus the moment they ask something, so the session shows **Needs you** without depending on their wording. Each switch says exactly what it adds. A question stays open until you type anything in that session.

### File references from the phone (phase 11)

#### Security
- Two read-only routes for any signed-in device, behind the existing host, origin and sign-in checks: `GET /api/refs` (one folder page) and `GET /api/refs/search`. They list names and file-or-folder only, inside the session's folder, never contents, sizes or dates. Every step opens folders from the pinned workspace descriptor without following links. Hidden names, `node_modules`, links, pipes and devices, names with control or direction-changing characters, and names that usually hold keys (`*.pem`, `id_rsa*`, `credentials*`, `secrets.*` and similar) are never listed. Page cursors are signed, so a client cannot ask for an offset it was not given. Search stops at 300 folders, 10,000 entries, 1.5 seconds or 50 matches.

#### Added
- **+ File** beside the message box: browse or search the session's folder and tap a file (or **Insert this folder**) to put its path at the cursor. Nothing is sent until you send the message.
- Search matches file and folder names; type a / to match whole paths.
- The path is plain by default, which every agent understands. In Settings, Claude Code, Gemini CLI and Kiro can use @ mentions instead, in each agent's own form; that makes the agent read the file into its conversation at once. Folders, and names with characters outside letters, digits, `.`, `_`, `-` and spaces, are always inserted as a plain path.

### Fast and easy to install (phase 10)

#### Security
- No new routes. Every API answer is still `no-store`. Only the public shell files get an ETag and `no-cache`, and the service worker still caches only those files. The host compresses a shell file once and keeps it in memory; nothing else is compressed.

#### Changed
- The app opens faster: shell files are sent gzipped and revalidated with an ETag, and the installed app serves them from its cache first. The cache name is a digest of every shell file, so an update is never a mix of old and new files; the update toast still asks before it takes over.
- In the background the app is quiet: the state poll slows to every 30 seconds, terminal output and pairing checks stop, and all of them catch up when you come back.
- The install page has a download button with the file size and SHA-256, the macOS 15 Gatekeeper steps (System Settings → Privacy & Security → Open Anyway), and WSL as the main Windows path. Native Windows is marked experimental.
- The site uses the aterus↗ logo.
- When a phone asks to pair, the Devices page says so and scrolls to the code step, unless you are typing in a field.
- The sidebar lists the agents installed on this computer, then a link to Help for the rest. OpenCode newer than version 1 shows a neutral "Untested version" note.
- Every Settings row is one 44 px label, so a tap anywhere on it works.
- The host's shell cache is now `aterus-shell-v18-<digest>`; the site's cache is `aterus-portal-v4`.

### Sessions at a glance (phase 9)

#### Security
- New routes, all behind the existing host, origin and sign-in checks. Phones may rename a session and archive or restore one; only the owner computer may delete one. `GET /api/sessions` (a page of 20 finished or archived sessions) and `GET /api/session` list only sessions inside the current workspace. Rename takes 1 to 120 printable characters on one line. Archive refuses a session that is still running. Delete works only on an archived, ended session, and removes its row and the terminal output Aterus saved for it in its own data folder. Project files are never touched.
- "Needs you" is decided on the computer, from approval questions verified in each agent's own source at a pinned commit: Codex, Gemini CLI and OpenCode. Claude Code, Kiro and Pi are never flagged, because their wording is not public or they have no such prompt. The page receives a yes or no only, never the agent's output. What you type is not stored; the host remembers only where the log ended when input last arrived, in memory.

#### Changed
- Sessions are compact rows grouped as **Needs you**, **Running** and **Finished**. Each row shows the title, agent, folder, a status chip in words and how long ago the session started. Finished collapses after five, with "Show all". On a phone, the page header is compact, so the first sessions show without scrolling.
- `/api/state` stays small: running sessions plus the 20 newest finished ones. **Load older sessions** fetches the rest a page at a time. Above ten sessions, a search box filters titles on the device.
- When an agent asks for approval, its row turns amber with a **Needs you** chip, the Sessions tab gets a dot, the page title starts with the count, the Home Screen app shows a badge where supported, and screen readers hear it once per question. Answering clears every signal.
- Rename a session from the ⋯ menu. Archive an ended session from its card; **Archived (N)** at the foot of the list brings it back, and the owner can delete it there after a confirm.
- A link to an older or archived session still opens it.
- Files: each Download link and the new **Insert path** button name their file. The preview has a header with the file name, size and **Close preview**, and is labelled "Preview of …". Upload is a button that states the 4 MiB limit. Insert path puts the file's relative path into the message box; nothing is sent until you send it.
- The host's shell cache moves to `aterus-shell-v17`. The new modules (`js/attention.js`, `js/views/session-list.js` and `js/views/session-actions.js`) are added to the host's explicit file list and to the offline shell.

### A terminal that fits a phone (phase 8)

#### Changed
- On a phone, the session header is one row: back, the title, its status and a **⋯** menu. The menu holds Project files (or Terminal), Copy text, Handoff, the text size and End session, which still asks first. The "going back keeps the agent running" note is a one-time tip with **Got it**; Help keeps the same advice. The F6 hint shows only on a desktop, and never on the Files tab. The terminal starts much higher on the screen.
- The key bar is two rows of six equal 44 px keys, the same for every agent: Esc · Tab · ⇧Tab · ↑ · ↓ · Enter, then Ctrl+C · ← · → · y · n · ⋯. The ⋯ key opens a sheet with 1↵ 2↵ 3↵, Ctrl+D, Ctrl+Z, PgUp, PgDn, / and Handoff, plus the older OpenCode keys when that version is in use. On a phone or tablet, the bar steps aside when you type on a hardware keyboard, and comes back when you tap the message box or the terminal.
- Text size: A− and A+ in the ⋯ menu, or pinch the terminal (12–16 px). The size is remembered on this device, and Settings shows it.
- Copy text: the last 500 lines of the terminal as plain, selectable text, with Copy all. The text stays on the device and leaves the page when the sheet closes.
- The message box grows to four lines and reads "Message the agent…". Enter sends and Shift+Enter adds a line. A message on several lines arrives as one: as a paste when the agent asks for pasted text, otherwise joined with spaces, so it is never sent early. A held or doubled Enter sends it once.
- Screen readers hear "This session has finished" (or how it ended) when a session you are watching ends. Leaving a session closes any of its sheets.
- The host's shell cache moves to `aterus-shell-v16`. The two new modules, `js/keys.js` and `js/views/session-tools.js`, are added to the host's explicit file list and to the offline shell.

### Trust the connection (phase 7)

#### Security
- Phone sign-ins now renew while in use and still end. A paired device's cookie is renewed at most once a day, and only on a successful request. The 30-day limit without use is unchanged. Every device is signed out 90 days after pairing, however often it is used, and must be paired again with a new QR code and the 6-digit code. Devices paired before this change count from the date the host first recorded pairing times. A failed request, a bad cookie or signing out never renews anything, and two requests at the same moment renew only once. The 90 days apply to "This computer" as well: after that, open Aterus again with the link it prints at startup (the Mac app does this for you).
- Signing out now also clears the cookie in the browser (an expiring `aterus=` cookie), not only on the computer.
- Sign-in sessions are recorded as such (a new `session_kinds` table, added on start-up), so "Start a new session like this" is never offered for one, even after a reload.

#### Fixed
- If the computer does not answer (asleep, Aterus closed, or phone access off), a paired phone no longer looks signed out. It shows "Can't reach your computer", explains the likely causes, retries on its own with the same back-off as the connection banner, and has Retry now. Only a real 401 or 403 shows the pairing screen.
- An ended session now says how it ended ("finished", "ended", "stopped with an error", "interrupted when Aterus closed") and offers "Start a new session like this" (same agent, folder, model and title) and "Back to sessions", in place of a disabled message box and keys. A detached live view offers no restart, because the original keeps running on the computer.
- A sign-in session is labelled SIGN-IN. When it ends, it offers "Back to" the session that needed the sign-in.
- While the phone shows its 6-digit code, it no longer repeats the earlier "scan the QR code" step. It shows "Code expires in m:ss" and a Start again button.
- A phone's pairing request appears on the computer within about a second. Devices now checks every second while a QR code or a request is out, and every 3 seconds otherwise.
- The Devices note now mentions the 90-day limit. The host's shell cache moves to `aterus-shell-v15`.

#### Tests
- Contract tests for cookie renewal, the 90-day cap and its pre-migration start, and no renewal on failures or sign-out. Fixture tests for the unreachable screen, the ended-session card, the sign-in way back, the phone countdown and the faster Devices check. A new end-to-end test reloads the app while the host is stopped and recovers without pairing again. End-to-end runs now also cover 360 px, in light and dark.

### End-to-end tests (phase 6)

#### Added
- `npm run test:e2e` runs the app in a real browser (Playwright 1.65.2, an exact-pinned dev dependency) against a real host on 127.0.0.1 with throwaway data and a fake agent. The tunnel is never started. Covered: first run and welcome, a new session with the folder picker, typing and output, Back keeping the agent running, End session with its confirmation, phone pairing (QR code, 6-digit code, approve, revoke, signed out), reconnecting after the host restarts, and the sign-in hint. Every page is checked with axe-core at 1440 and 390 px in light and dark. `npm run test:e2e:install` downloads Chromium into `node_modules/.cache` only. `npm test` and the Render build are unchanged.
- `.npmrc` sets `ignore-scripts=true`: npm never runs package install scripts in this repo.

#### Fixed
- After you approve a phone, the Paired devices list now shows it without leaving the Devices page. The phone becomes a device only when it collects its sign-in a moment after approval, so the page now checks every 3 seconds (for up to a minute) and adds the phone to the list when it appears. It never replaces the list while focus is inside it or a device dialog is open. The host's shell cache moves to `aterus-shell-v14`.

### Release (phase 5b)

#### Security
- The desktop build inputs are pinned by SHA-256 in `host/requirements-build.txt` (PyInstaller 6.16.0 and its dependencies, and pywinpty 3.1.2 for Windows), so `pip install --require-hashes` refuses anything else. `host/build-desktop.py` refuses to build with any Python other than the one the notices name.
- The bundled cloudflared executable's SHA-256 is recorded next to the release archive's in `THIRD_PARTY_NOTICES.md` and `host/vendor/bin/NOTICE.md`, and a test checks it against the app inside the download.

#### Changed
- Version 0.2.0. New `Aterus-mac-arm64.zip` and `Aterus-host.zip`, both carrying `LICENSE`, `LICENSE-MIT`, `LICENSE-APACHE` and `THIRD_PARTY_NOTICES.md`. `releases.json` lists their new sizes and SHA-256, and a test checks them against the files.
- `THIRD_PARTY_NOTICES.md` now names the bundled Python version, the cloudflared release and executable hashes, and pywinpty's license (copied from its pinned source package; Windows desktop build only). The license texts of the libraries built into the bundled Python (OpenSSL, SQLite, Tcl/Tk, zlib and others) now ship in the app, under `vendor/python-licenses/`, taken from the hash-checked python-build-standalone release.
- In the Mac app, PyInstaller replaces cloudflared's Cloudflare code signature with an ad-hoc one; the code is unchanged. Both hashes are recorded.
- The website's Install and Security pages register its offline cache too, not only the home page. The website cache moves to `aterus-portal-v3` and the host's shell cache to `aterus-shell-v13`.
- Install guidance notes that OpenCode 2 is not yet verified with Aterus, and that Google replaced Gemini CLI with Antigravity CLI for unpaid tier and Google One users. Each note links its official source.

### Revamp phase 5a (public website and docs)

#### Security
- The public website keeps its Content Security Policy unchanged and still loads only its own files. The new pages (`install.html`, `security.html`) and files (`tokens.css`, `theme.js`) are added to the server's explicit allowlist; every other path stays 404. The "Open my workspace" check in `connect.js` is unchanged.
- New `SECURITY.md`: report vulnerabilities through GitHub private vulnerability reporting. No email address is published.
- The host app shows agent install commands as plain text. It adds no new outbound links, so it still links only to the Aterus website and the issue tracker.

#### Changed
- The website uses the host app's design: the same colour tokens, type scale, light and dark themes, focus styles and 44 px targets. `dist/tokens.css` and `dist/theme.js` are exact copies of the host's files, and a test keeps them identical.
- New pages:
  - **Install**: Mac download, Windows ("experimental, run from source"), Linux ("run from source, install cloudflared yourself"), coding agents and phone setup.
  - **Security**: the protections explained in plain words.
- The home page explains what Aterus is and how phone pairing works. Old links (`#how`, `#install`, `#connect`, the downloads, `CONNECT.md`, `RELEASE-NOTES.md`, `releases.json`, `/healthz`, `/v1/releases`) keep working.
- Agents shown as "Not installed" now come with install guidance in Welcome, Help and New session. The commands come from one source, `agent-guide.js`, with each agent's official page and the date it was checked. Only official npm and Homebrew commands are printed. Kiro, whose only official install is a piped script, links to its official install page instead. The website and README show the same commands, and a test checks them.
- README rewritten: quick start, install, pairing, troubleshooting, FAQ, security and license. The usage and connection guides describe the current pairing flow, where you type the phone's 6-digit code on the computer.
- Removed `vercel.json`, `.openai/hosting.json` and `scripts/connect-backend.cjs` (formerly an optional Vercel frontend). Nothing else referenced them, and Render serves everything. The Render build and start commands are unchanged.
- The website's offline cache moves to `aterus-portal-v2`, and the host's shell cache to `aterus-shell-v12`.

### Revamp phase 4b (problem codes and sign-in hints)

#### Security
- Session start failures now carry stable codes: `AGENT_NOT_INSTALLED`, `WORKSPACE_MISSING`, `SESSION_LIMIT` and `AGENT_START_FAILED`. Their messages are fixed text and never include a local path or raw OS error. The tunnel status adds a `code` (`TUNNEL_TIMEOUT`, `TUNNEL_ENDED`, `TUNNEL_CONNECTOR_MISSING` and so on) beside its existing message.
- Known agent problems are found by fixed text patterns in the last 8 KB of a session's output. Every pattern names its source file and pinned commit in a code comment and has its own match and near-miss test. Only a code is sent (`problem` in `/api/output`, `event: problem` on the stream); no agent output is turned into a hint, and the old free-text `hint` is gone for normal sessions. Kiro has no patterns. Sign-in sessions are never flagged.
- Text typed into a session is not read as the agent's own output. To skip its echo, the host keeps the last 20 typed lines of each running session (up to 400 characters each) in memory only. They are never written to disk or logs. Each line hides only its own echo, so a question about an error does not hide the agent printing that error later. Nothing typed into a sign-in session is kept, and a session's lines are freed when it ends; it then keeps only its final problem code. Sessions from before a restart report no problem.
- When a device already has 4 open streams (or 16 are open in all), the stream is accepted, gets one `event: limit` and closes at once. It holds no stream slot. The caps are unchanged. Before, the browser got a 429 that EventSource cannot read.

#### Changed
- Errors with a known code show fixed, plain text ("That folder no longer exists on this computer. Choose another folder.").
- When an agent prints that it needs a sign-in (for example Claude Code's "Please run /login"), the session page shows "Claude Code needs you to sign in." with a "Sign in to Claude Code" button, which opens the agent's own sign-in in the workspace. Gemini and Pi are told what to type in the session (`/auth`, `/login`). OpenCode's missing coder agent has its own notice. The notice clears once the line scrolls out of the last 8 KB.
- A stream turned away by the limit switches that session to polling at once, without retries.
- After Aterus restarts on the computer, the banner reads "Aterus restarted on your computer. Sessions that were running have stopped." This is true for both a clean stop and a crash. Each session card shows its real state (Stopped or Interrupted).
- The service worker cache moves to `aterus-shell-v11`.

### Licensing

#### Added
- Aterus's own code is dual-licensed `MIT OR Apache-2.0`: `LICENSE`, `LICENSE-MIT` and `LICENSE-APACHE` at the repo root, and `"license"` in `package.json`.
- `THIRD_PARTY_NOTICES.md` lists each bundled component (xterm.js, QR code generator, Python, PyInstaller, cloudflared, pywinpty) with its version, license and license file. Existing vendor license files are unchanged.
- The host download (`host/release.py`) and the desktop app (`host/desktop.spec`) include all four files. The build fails if any is missing. The host does not serve them; its static-file allowlist is unchanged.

### Revamp phase 4a (live output and connection states)

#### Security
- New `GET /api/output/stream` sends a session's terminal output as Server-Sent Events. It goes through the same central request checks as every other route (allowed Host, same-site, signed-in device, sessions inside the workspace only) and is served under the unchanged CSP (`default-src 'self'`). Read-only Terminal snapshots keep polling.
- Live streams have their own limits and do not use the 32 total / 16 per-address request slots: at most 4 streams per device (counted by device, since tunnel traffic all comes from 127.0.0.1) and 16 in all. A stream that cannot be written for 15 s is closed. Every stream ends after 30 minutes and reconnects. A revoked or signed-out device gets a `signed-out` event at the next 15 s heartbeat, even while a long backlog is still being sent, and its stream closes. These heartbeat checks only read the device: an open stream does not count as activity and never extends the 30-day idle limit. Changing the workspace or stopping the host ends every stream at once.
- A resume position (`Last-Event-ID` or `offset`) must be plain ASCII digits and no later than the end of the log; anything else is rejected with `INVALID_OFFSET`. If something fails after a stream has started, the stream just closes; no second response is written into it. A second `Last-Event-ID` header is rejected like other duplicate headers. Each event carries at most 64 KB of output.
- The service worker never intercepts or caches `/api/output/stream`.
- `/api/state` includes `instance`, a random id that is new each time the host starts. It identifies nothing else.

#### Changed
- Terminal output arrives as it is written instead of every half second. Output resumes from the last byte the terminal showed after a drop. The page closes a broken stream itself and makes one normal request. If the device was signed out, it shows the sign-in screen and stops. If the network is down, it waits for the connection to come back. Otherwise it reconnects with a short backoff. After three drops in a row, or if nothing at all arrives within 20 s (for example behind a buffering proxy), that session falls back to polling.
- The header shows the connection state in words: Online, Reconnecting or Offline. When Aterus on the computer can't be reached, one banner says so and counts down to the next try (1, 2, 4, 8, 16, then every 30 s, with jitter). "Retry now" tries at once. There is no more error toast every few seconds. When the device is offline, the banner says so and Aterus retries as soon as the network is back. Screen readers hear each change once.
- When Aterus restarts on the computer, a banner says that running sessions were interrupted. Open views refresh, and the banner can be dismissed.
- The old offline notice from the install support code is replaced by the banner above.
- The service worker cache moves to `aterus-shell-v10`.

### Revamp phase 3b (welcome and agent sign-in)

#### Security
- The welcome page is for the owner only. Paired devices that open `#/welcome` go to Sessions and never call `/api/onboarding`, which stays owner-only on the host. No new host route is added.
- Sign in runs the agent's own sign-in in a terminal on this computer, using the fixed command the host already had (`claude auth login`, `codex login`, `kiro-cli login`, `opencode auth login`). Agents without a CLI login command (Gemini, Pi) open a normal session. Aterus does not probe sign-in status for this, and never reads, stores or sends agent credentials.

#### Changed
- First run: the owner lands on a welcome page with three steps: agents run on this computer, the workspace folder (and how to change it from the desktop app or `--workspace`), and signing in to each agent. Next steps are "Start your first session" and "Pair your phone". "Skip for now" is always there. Finishing or skipping is saved once for this install; Help reopens the page.
- Agent sign-in guidance comes from one source and appears on the welcome page, in Help and in the New session sheet.
- An agent without a sign-in check reads "Sign-in unknown". A missing agent always reads "Not installed", even before the first status check finishes.
- Help describes pairing with the typed 6-digit code.
- Devices: "Enable phone access" and its tunnel note are hidden once phone access is ready. Each device shows its name and one marker ("This device", or its kind). The owner's code field suggests one-time codes. On the phone, the 6-digit code is full-contrast text.
- The service worker cache moves to `aterus-shell-v9`.

### Revamp phase 3a (pairing and devices)

#### Security
- Approving a phone now needs the 6-digit code shown on the phone, typed on the computer. The owner screen no longer shows the code; the host compares it in constant time, and three wrong codes reject the request. The one-use QR code, 10-minute expiry, rate limit and pending cap are unchanged.
- New owner-only `POST /api/device-name` renames a device: 1–40 characters after trimming, no control or format characters. Names are always rendered as text. Requested phone names are capped at 40 characters.
- New owner-only `GET`/`POST /api/onboarding` stores a plain first-run flag in the data directory (no UI yet). Paired devices get the normal owner-only denial.
- The phone link carries the one-use pairing code, so it comes with a warning to open it only on your own phone. The phone removes the code from the address bar before using it.

#### Changed
- The Devices page walks through pairing in three steps (turn on phone access, scan the QR code, type the code) with clear states for ready, waiting, paired, expired and failed.
- The paired devices list shows each device's name, kind, when it was paired and when it was last active, and marks the current device. Rename and Revoke access open confirmation dialogs.
- The devices table gains a `created` column through an additive migration. Devices paired before this release keep their data and show "Paired before <date>".
- A badge on Devices shows how many phones are waiting for approval (in-app only, no browser notifications). `/api/state` includes this count for the owner only.
- A phone that is revoked or signed out clears what it showed, stops polling and says "This device was signed out. Pair again." There are no retries.
- Small fixes from the phase 2 screenshots: no install banner on the session page, no "Up one level" at the workspace root, session cards show the folder relative to the workspace, correct singular labels, looser heading letter-spacing, and a typed path in Advanced refreshes or clears the folder picker.
- The service worker cache moves to `aterus-shell-v8`.

### Revamp phase 2 (design system and app layout)

#### Security
- API errors never carry local paths or raw OS text. File and OS failures map to stable codes (`FILE_NOT_FOUND`, `FILE_FORBIDDEN`, `FILE_EXISTS`, `STORAGE_FULL`, …), and every error message is scrubbed for POSIX, home, Windows drive and UNC paths. Tunnel status messages go through the same scrub.
- New `GET /api/folders` (device access) lists visible, real folders inside the workspace for New session, using the same pinned, no-follow directory walk as file access. It returns relative paths only and is disabled on Windows like file access.
- The shell may link out only to an allowlist (the website and the issue tracker), with `target="_blank" rel="noopener noreferrer"`; remote scripts, styles, images and CSS URLs stay forbidden. The CSP is unchanged.

#### Changed
- Design tokens with light and dark themes (WCAG AA contrast checked by tests), a 16px body / 12px minimum type scale, visible keyboard focus, 44px targets and reduced motion.
- App shell: sidebar on desktop, bottom tab bar on phones, and hash routes `#/sessions`, `#/sessions/:id`, `#/devices`, `#/help`, `#/settings`.
- Sessions open as a full page with a status header, terminal, composer and key bar. Back only closes the page and never stops the agent; End session asks for confirmation. On phones the tab bar hides on the session page and while the keyboard is open.
- Status chips pair an icon with a word for every session state.
- New session is a sheet with agent readiness cards, a folder picker and an Advanced section (typed path, model, native session). Attach is a stepped sheet.
- New Help and Settings pages. Settings holds the theme, terminal text size (12–16px) and screen reader mode, install guidance and sign out. Device-local preferences: `aterus-theme`, `aterus-terminal-font-size`, `aterus-terminal-screen-reader` (none are secret).
- Install guidance moved from a floating button (which covered Revoke) into Settings and a dismissible in-page banner.
- Accessibility: page titles and focus follow every route change; live regions are written only when their text changes; on phones the session page takes the sidebar, header and tab bar out of the tab order and carries the notices with it. The terminal keeps Tab for the agent, so F6 moves to the message box and Shift+F6 to the header. Terminal colours are lifted to 4.5:1 contrast. Session cards are named by their visible text. axe-core (a pinned dev dependency, never served) reports no violations across the main views at 1440, 390 and 360px in both themes.
- The service worker cache moves to `aterus-shell-v7`.

### Revamp phase 1 (foundation)

#### Security
- HTTP-level contract tests pin every host security invariant: owner bootstrap, pairing, request checks, response headers, workspace and file access, owner-only routes, service worker caching and direct agent execution.
- Parser-level rejections (for example 431) now carry the same security headers as every other response.
- Project file listings include only regular files; FIFOs and other special files are excluded.
- Non-owners receive 403 (not 400) from owner-only device routes.

#### Changed
- `aterus.py` is split into `hub.py`, `http_server.py` and `routes.py`, with a route table that declares each route's access (public, device or owner). `aterus.py` remains the entry point and compatibility import.
- The dashboard is split into vanilla ES modules (`public/js`) and layered stylesheets (`public/css`: tokens, base, components, views). No bundler or runtime dependency is added.
- The phone-setup panel is static markup inside the Devices view instead of DOM injected at runtime.
- The service worker cache moves to `aterus-shell-v5` and removes `aterus-shell-v4` on activation.
- Static assets are served from an explicit allowlist with explicit content types.
- API errors are `{"error": message, "code": STABLE_CODE}`; HTTP statuses are unchanged.
- **Open Aterus** issues a fresh one-use owner credential each time and retires the previous unused one. A browser already signed in as owner keeps its device instead of creating another.
- The desktop host prefers port 4380 and falls back to a free port only when 4380 is busy.
- `host/VERSION` is the single version source for the macOS bundle, `dist/releases.json`, the website and the README.
- The Help and updates button opens https://aterus.pages.dev/. Repository links point to https://github.com/allaboutaryan/Aterus.
- The host README describes the current state; milestone history moved here.

## Earlier milestones (up to 0.1.1, development build)

### Mobile layout and public hosting
The source PWA now tracks the visual viewport when the phone keyboard opens, respects screen safe areas, and keeps terminal input and horizontally scrollable 44px keyboard controls reachable. Existing JavaScript fixtures pass with a simulated 360px viewport; physical phone rendering remains unverified. The rebuilt native Mac app self-test again returned shell 200 / unpaired API 401 with no tunnel activation.

The public portal source is prepared for Vercel, with an installable public launcher, original responsive layout and public-only offline caching. A separate Render public release/health service and five-minute UptimeRobot provisioning script are available. These are not a centralized multi-user session relay; users still connect to their own paired HTTPS host. Permanent Vercel/Render deployment and UptimeRobot activation require provider account access.

### Desktop / phone connection (2026-11-02)
Implemented a desktop workspace chooser, per-user Aterus data, opt-in sign-in startup, bundled macOS arm64 connector, explicit temporary HTTPS activation, local QR generation and pending phone pairing requiring desktop verification/approval. Pair requests expire, secrets remain in memory, and tokens are issued once after approval. Connection shutdown clears pairing state. PWA installation guidance and reconnect/update behavior are included.

Validation: 88 Python tests: 87 passed, 1 native Windows skip. Three JavaScript fixture suites passed. Packaged Mac app self-test returned HTTP shell 200, unauthenticated API 401 and local QR output with connector present; no tunnel started. Frozen worker real PTY execution also passed. No physical phone, native Windows GUI, QR scan, actual tunnel route or background notification test has passed. The Apple Silicon app is a development build, without Developer ID signing/notarization. Stable managed relay, signed automatic native updates, arbitrary external-terminal control and background push remain gaps.

### Security verification
The saved user-run Docker output for source revision 122da46442325f060c69b550d35b86568ebc5537 reports 98 tests in 13.761 seconds, OK (skipped=1): 97 passed, including all eight security regressions, with only native Windows ConPTY execution skipped. The run used an unprivileged container, no network, read-only root filesystem, no host mounts, dropped capabilities and bounded resources.

The three low-severity findings are addressed by the tested source changes: bounded HTTP admission/deadlines and early authentication; current-workspace authorization plus pinned directory descriptors; and valid-code pairing recovery without weakening owner approval. The focused original/alternate triggers and normal-host controls in this suite pass. This does not establish physical phone, native Windows or full native-binary/minified-terminal audit coverage.

### Kiro first milestone
Kiro CLI 2.36.0 is installed. Its help confirms `chat`, `--model`, `--resume-id`, `--list-sessions`, `--list-models`, and JSON output. Actual discovery/account access is blocked in this execution environment; its account probe reports no signed-in account. The earlier sandbox probe reported Claude signed out, but user-run screenshots now confirm real Claude responses through Aterus using the existing Mac login. Codex reports signed in; its model exchange remains unverified.
