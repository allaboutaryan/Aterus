# Aterus validation — 1 November 2026

## 0.4.0 verification (12 December 2026)

A development build: nothing is published under this version, and the released 0.3.1 assets are
untouched. `dist/` carries 0.4.0 so the downloads on the site stop naming a version that was
already published.

The downloads were rebuilt from source revision 4a4d04f2e819ac9d44857b8928131142cb6f0814 with
`scripts/repack-mac-app.sh`, which signs last. `codesign --verify --deep --strict --verbose=2`
reports *valid on disk* and *satisfies its Designated Requirement* both on the signed bundle and
on the app extracted from the archive that ships, and `spctl --assess --type execute` reports
**rejected** -- the ordinary verdict for an app that is signed but not notarized. The signature is
still ad-hoc and the app is still not notarized.

The isolated Docker run for that revision reports 453 tests, OK (skipped=1): 452 passed, with only
native Windows ConPTY execution skipped. `npm test` passes, and `npm run test:e2e` passes 114 of
120 at 1440, 390 and 360 px, light and dark, axe-core clean on every page; the six skips are the
one notification flow per viewport, which needs ATERUS_E2E_PYTHON set to a Python that has the
push packages.

Sign-in is now read for OpenCode, from the `opencode auth list --format json` its documentation
publishes. That JSON's shape is not documented, so a shape Aterus cannot read leaves the card
unchanged rather than reporting a guess. Gemini CLI and Pi report that their CLIs offer no way to
check: Gemini CLI's authentication documentation names no status command, and `pi auth check`
requires `--provider <name>` while publishing no list of valid providers. No agent sign-in is
probed in any test; every case runs against fixtures.

Every check of the host now carries a ten-second deadline. A socket that accepts a connection
and then answers nothing -- a tunnel left standing in front of a computer that has gone -- used
to leave that promise pending for ever, so the page kept saying "Online" with no banner and
scheduled no further check. An end-to-end test stops the host and listens on its port with a
socket that accepts and never replies: without the deadline the banner never appears at all, and
with it the page says it is reconnecting and goes on trying.

Still not verified: native Windows, and any real phone.

## 0.3.1 verification (11 December 2026)

The Mac app is signed again. The 0.3.0 download had been repackaged after signing, which left
`Contents/_CodeSignature/CodeResources` sealing four files the app no longer contained
(`Resources/public/index.html`, `css/views.css`, `js/views/terminal.js` and `sw.js`).
`codesign --verify --deep --strict` named each one and `spctl --assess` refused the app, which is
the path macOS presents as "damaged". The published 0.3.0 assets are unchanged and were never
replaced.

Packaging now signs last: `scripts/repack-mac-app.sh` puts the web files in, writes the version,
signs ad-hoc, then archives with `ditto -c -k --sequesterRsrc --keepParent`. `codesign --verify
--deep --strict --verbose=2` reports *valid on disk* and *satisfies its Designated Requirement*
both on the signed bundle and on the app extracted from the archive that ships, and `spctl
--assess --type execute` reports **rejected** -- the ordinary verdict for an app that is signed
but not notarized, not a sealed-resource failure. The signature is ad-hoc and the app is still not
notarized. `cloudflared` inside the app keeps the SHA-256 THIRD_PARTY_NOTICES.md names, because
signing does not descend into the nested binaries.

`tests/release.cjs` now reads that seal out of the download itself and re-hashes all 281 sealed
files, so a release with a stale signature fails `npm test` on any machine.

The isolated Docker run for source revision fb49ff308d3204f735bf6ab24f0aeb9295296bf4 reports 452 tests, OK
(skipped=1): 451 passed, with only native Windows ConPTY execution skipped. `npm test` passes, and
`npm run test:e2e` passes 114 of 120 at 1440, 390 and 360 px, light and dark, axe-core clean on
every page; the six skips are the one notification flow per viewport, which needs ATERUS_E2E_PYTHON
set to a Python that has the push packages. The downloads were rebuilt and signed from that
revision.

## 0.3.0 verification (10 December 2026)

The isolated Docker run for source revision cc056988c877899016c61a8a4db975de538a8ce6 reports 447 tests, OK (skipped=1): 446 passed, with only native Windows ConPTY execution skipped. `npm test` passes, and `npm run test:e2e` passes 84 of 84 (fourteen flows, the push flow with a Python that has the push packages, at 1440, 390 and 360 px, light and dark, axe-core clean on every page). The Mac app reports version 0.3.0; its code signature is ad-hoc and it is not notarized. The downloads were rebuilt from that revision.

P3, finishing setup on a phone (11 December 2026): the isolated Docker run for source revision b6cb21e1134cfcec1507320e37a42430bb21b099 reports 452 tests, OK (skipped=1): 451 passed, with only native Windows ConPTY execution skipped. `npm test` passes, and `npm run test:e2e` passes 84 of 84 (fourteen flows, the push flow with a Python that has the push packages, at 1440, 390 and 360 px, light and dark, axe-core clean on every page). The downloads were rebuilt from that revision.

P2, answering on the phone (11 December 2026): the isolated Docker run for source revision 09b26d8f0c6a56bc6453c13843c931a5d95cfdad reports 452 tests, OK (skipped=1): 451 passed, with only native Windows ConPTY execution skipped. `npm test` passes, and `npm run test:e2e` passes 84 of 84 (fourteen flows, the push flow with a Python that has the push packages, at 1440, 390 and 360 px, light and dark, axe-core clean on every page). The downloads were rebuilt from that revision.

P1, phone first run (11 December 2026): the isolated Docker run for source revision 4d7a1939ba483c5a926ee53e177392482144e5d2 reports 447 tests, OK (skipped=1): 446 passed, with only native Windows ConPTY execution skipped. `npm test` passes, and `npm run test:e2e` passes 84 of 84 (fourteen flows, the push flow with a Python that has the push packages, at 1440, 390 and 360 px, light and dark, axe-core clean on every page). The downloads were rebuilt from that revision.

## 0.2.0 verification (9 December 2026)

Phase 16 (10 December 2026): the isolated Docker run for source revision 3bef51c20996e30622f361d18dc88716c170c92b reports 447 tests, OK (skipped=1): 446 passed, with only native Windows ConPTY execution skipped. `npm test` passes, and `npm run test:e2e` passes 84 of 84 (fourteen flows, the push flow with a Python that has the push packages, at 1440, 390 and 360 px, light and dark, axe-core clean on every page). The downloads were rebuilt from that revision.

Phase 15 (10 December 2026): the isolated Docker run for source revision 1086890eb6755c5afe98fa3dfab2c753f622a976 reports 405 tests, OK (skipped=1): 404 passed, with only native Windows ConPTY execution skipped. `npm test` passes, and `npm run test:e2e` passes 78 of 78 (thirteen flows, the push flow with a Python that has the push packages, at 1440, 390 and 360 px, light and dark, axe-core clean on every page). The downloads were rebuilt from that revision.

Phase 14 (10 December 2026): the isolated Docker run for source revision 0e36b8ece69ddc4a37af54785162291a47763fd1 reports 368 tests, OK (skipped=1): 367 passed, with only native Windows ConPTY execution skipped. `npm test` passes, and `npm run test:e2e` passes 72 of 72 (twelve flows, the push flow with a Python that has the push packages, at 1440, 390 and 360 px, light and dark, axe-core clean on every page). The downloads were rebuilt from that revision.

Phase 13 (10 December 2026): the isolated Docker run for source revision e1c1c0a1c95d4febe8d1e1e7b37ee0080f43febf reports 343 tests, OK (skipped=1): 342 passed, with only native Windows ConPTY execution skipped. `npm test` passes, and `npm run test:e2e` passes 66 of 66 (eleven flows, the push flow with a Python that has the push packages at 1440, 390 and 360 px, light and dark, axe-core clean on every page). The downloads were rebuilt from that revision.

Phase 12 (10 December 2026): the isolated Docker run for source revision 9487a2903e4daf91e925291286ad510b2a200d25 reports 301 tests, OK (skipped=1): 300 passed, with only native Windows ConPTY execution skipped. `npm test` passes, and `npm run test:e2e` passes 60 of 60 (ten flows at 1440, 390 and 360 px, light and dark, axe-core clean on every page). The downloads were rebuilt from that revision.

Phase 11 (10 December 2026): the isolated Docker run for source revision babf327b8313e3a7ad49da11a798d0a7582e8caf reports 275 tests, OK (skipped=1): 274 passed, with only native Windows ConPTY execution skipped. `npm test` passes, and `npm run test:e2e` passes 54 of 54 (nine flows at 1440, 390 and 360 px, light and dark, axe-core clean on every page). The downloads were rebuilt from that revision.

Phase 10 (10 December 2026): the isolated Docker run for source revision ec093705c5155a8833f1644c3303dbc208d9087a reports 266 tests, OK (skipped=1): 265 passed, with only native Windows ConPTY execution skipped. `npm test` passes, and `npm run test:e2e` passes 48 of 48 (eight flows at 1440, 390 and 360 px, light and dark, axe-core clean on every page). The downloads were rebuilt from that revision.

Phase 9 (10 December 2026): the isolated Docker run for source revision 49f44df14bb433789cd7b61158935f7619051d06 reports 263 tests, OK (skipped=1): 262 passed, with only native Windows ConPTY execution skipped. `npm test` passes, and `npm run test:e2e` passes 48 of 48 (eight flows at 1440, 390 and 360 px, light and dark, axe-core clean on every page). The downloads were rebuilt from that revision.

Phase 8 (10 December 2026): the isolated Docker run for source revision 6345a4f59b39cff9b826e8054386c6b13a2b67b5 reports 245 tests, OK (skipped=1): 244 passed, with only native Windows ConPTY execution skipped. `npm test` passes, and `npm run test:e2e` passes 42 of 42 (seven flows at 1440, 390 and 360 px, light and dark, axe-core clean on every page). The downloads were rebuilt from that revision.

Phase 7 (10 December 2026): the isolated Docker run for source revision 107d1263e6be8165c11abccf66a165be1ddb23d5 reports 245 tests, OK (skipped=1): 244 passed, with only native Windows ConPTY execution skipped. `npm test` passes, and `npm run test:e2e` passes 36 of 36 (six flows at 1440, 390 and 360 px, light and dark, axe-core clean on every page). The downloads were rebuilt from that revision.

The isolated Docker run (`scripts/check-security.sh`: no network, read-only root filesystem, all capabilities dropped, no host mounts) for source revision 9668636081c7c1264f6f536899e26e8f458424b6 reports 237 tests, OK (skipped=1): 236 passed, with only native Windows ConPTY execution skipped. `npm test` passes, and `npm run test:e2e` passes 20 of 20 (five flows at 1440 and 390 px, light and dark, axe-core clean on every page). The Mac app was built with Python 3.13.15 and PyInstaller 6.16.0 installed from hash-pinned requirements; its code signature is ad-hoc and it is not notarized. `releases.json` lists the downloads' sizes and SHA-256. Physical phone and native Windows runs are still not verified.

## Earlier security verification (1 November 2026): passing isolated Docker run

The saved user-run Docker output for source revision 122da46442325f060c69b550d35b86568ebc5537 reports 98 tests in 13.761 seconds, OK (skipped=1): 97 passed, including all eight security regressions, with only native Windows ConPTY execution skipped. Earlier failed fixture runs below are historical. The run used an unprivileged container, no network, read-only root filesystem, no host mounts, dropped capabilities and bounded resources.

The three low-severity findings are addressed by the tested source changes: bounded HTTP admission/deadlines and early authentication; current-workspace authorization plus pinned directory descriptors; and valid-code pairing recovery without weakening owner approval. The focused original/alternate triggers and normal-host controls in this suite pass. This does not establish physical phone, native Windows or full native-binary/minified-terminal audit coverage.

## Automated results

Command: `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s tests -v`

**51 tests discovered; 50 passed; 1 skipped; no failures in the latest run.** The skipped check is native Windows ConPTY, which cannot run on this Mac. The real loopback socket check now passes in this execution context. Earlier runs skipped it due to PermissionError. Additional HTTP handler boundary tests still use in-memory byte streams; those are not browser tests.

Passing coverage:

- Installed-help/version-dependent CLI arguments; unsafe option-like IDs; unknown/blocked authentication; bounded probe duration/output; no account identity in health responses.
- Native Kiro session identity matching, duplicate/unknown-schema rejection and model discovery fixtures. These fixture schemas are not yet confirmed against an authenticated Kiro installation.
- Real local PTYs: interactive input/output and no shell fallback; normal exit; resize; Ctrl+C; stop; stdin EOF and SIGTERM with resistant agents; cleanup when descendants retain the terminal.
- Hashed device credentials; single-use and expired pairing; rate limit; 30-day idle expiry; revocation; local bootstrap; host/origin/fetch-site/content-type/transfer-encoding/duplicate-header checks.
- Launch-root workspace boundary; regular-file access; hidden file/traversal/symlink rejection; exclusive-create uploads; symlink upload collision; single-instance locking and restart history recovery.
- Public asset routes including xterm/PWA icons. Explicit handoff produces a reviewable control-character-free draft and does not inject input into a starting CLI.
- launchd plist scope/arguments, invalid configuration rejection, no owner credential logging.

`node tests/test_browser_glue.cjs`: **passed**. Node VM fixtures check serialized input, rejection of stale input after changing sessions, raw VT bytes delivered unchanged to a renderer stub, offsets committed after renderer callback, and reconnect offset preservation. This does not exercise xterm rendering, a real DOM or networking.

`node --check public/app.js` and `node --check public/sw.js`: **passed**.

## Actual CLI evidence

- Kiro CLI **2.36.0** is installed. Its installed help verifies `chat`, `--model`, `--resume-id`, session/model listing and JSON format flags. `whoami --format json` reports no account. Session/model queries fail with an OS permission error while loading login state. No real Kiro response or approval has been verified.
- Claude CLI is installed. The earlier restricted probe reported signed out, but subsequent user-run screenshots confirm a real prompt, response, remembered context and follow-up through Aterus using the existing Mac login.
- Codex CLI is installed; `login status` reports signed in. No actual model exchange was run.
- Legacy Go OpenCode executable is installed; no newer HTTP/API assumptions were made.
- Gemini and Pi are not installed.

Probes intentionally suppress identity/credential output. No login, account-permission change, public tunnel, external deployment or background service was activated.

## Blocked/unverified gates

| Gate | Result | Smallest next action |
|---|---|---|
| Live HTTP/browser flow | Socket transport now passes; user screenshots confirm Claude browser exchange. Automated rendering remains unverified | Restart the server to load changes and open the private startup URL |
| Signed-in Kiro exchange and tool approval | No account; login/session storage access blocked here | Run `kiro-cli login` on Mac, then follow README Kiro milestone |
| Actual session/model JSON schema | Blocked by same account/session access | Run native discovery after login; adapt parser only to observed schema if it differs |
| Desktop/mobile rendering and xterm TUI | Not verified | Exercise live app in desktop browser and mobile viewport; verify cursor/redraw/input/resize/reconnect |
| iPhone Wi-Fi/cellular and revocation | Not verified; no authorized HTTPS origin configured | Configure user-controlled HTTPS proxy, pass exact `--public-url`, pair phone |
| Home Screen PWA | Metadata and worker implemented; install not verified | Add HTTPS app to Home Screen on iPhone |
| Background completion/failure/approval push | Not implemented | Implement Web Push subscriptions/delivery/preferences after structured turn/approval states |
| Startup activation | Configuration generated in fixtures only | Follow lifecycle.py instructions after owner pairing, with manual service stopped |

The first requested end-to-end milestone is **not yet achieved**. Full Shed parity is **not achieved**. PARITY.md retains every audited missing capability, including routing, queues, structured conversations, external and Codex Desktop sessions, inter-session exchanges, phone sharing/Shortcuts, QR, push, idle cleanup and full lifecycle tooling.

## Known implementation ceilings

xterm.js is the locally available 6.1.0-beta.304 distribution, with its MIT license preserved; browser compatibility remains unverified. Agent process-group cleanup cannot control intentionally detached groups. Raw logs are unbounded and survive shutdown; live processes do not. Background health probes report auth state rather than actual API availability. Handoffs transfer a user-reviewed text excerpt and workspace, not native memory, tool state or permissions. Approval/turn completion is not inferred from terminal silence. No idle timeout kills potentially busy agents.


## OpenCode implementation and runtime evidence

Installed executable: `/opt/homebrew/bin/opencode`, Homebrew Go version **0.0.55**. Its actual root help and packaged README were inspected, alongside official current CLI documentation. It has no `--model`, `--session`, `auth login`, JSON session-list or model-list commands. Its interactive editor uses Ctrl+S to submit; Ctrl+O opens models, Ctrl+A sessions and Ctrl+X cancels generation. Aterus now detects this interface, submits prompts accordingly, exposes the controls and disables unsupported model/resume/login fields. Normal TUI approvals are retained. Legacy noninteractive prompt mode is unused because its documentation says it auto-approves permissions.

Newer-CLI adapters are capability gated and fixture tested: model/session flags, explicit provider login, model roster filtering, exact-workspace native discovery, resume identity/duplicate validation and malformed-output handling. A modern OpenCode executable is not installed here; these fixtures do not prove modern runtime compatibility. Auth/readiness remains provider-unverified instead of borrowing Claude account status.

Actual PTY smoke checks started the installed binary in disposable clean workspaces. Initially it emitted terminal negotiation and stayed running; after scripted replies to foreground/background-color queries it exited **1** with **`Error: agent coder not found`**. No prompt or provider API request was submitted. This is a real startup failure in the clean test workspace, not a successful OpenCode exchange. Aterus now recognizes that exact error and displays static guidance to check OpenCode's provider and coder-model configuration without returning credential/config contents. No global CLI upgrade, account configuration or permission change was performed.

The missing native coder/provider setup is the remaining blocker for a real legacy OpenCode response. Configure that OpenCode installation on the Mac using its own documented configuration, then restart Aterus and test OpenCode in a dedicated workspace. The existing Claude Code subscription/login is not evidence that the legacy OpenCode provider is configured.

Five OpenCode fixture tests cover legacy/newer variants, unsupported flags, login behavior, native workspace boundaries and duplicate identities, model parsing and unknown authentication. Browser glue also verifies Ctrl+S for legacy versus Enter for newer OpenCode/Claude. Authenticated handler tests exercise the controls endpoint. The previous stopped-vs-failed status correction and disabled Send regression now pass too.

User screenshot evidence confirms Claude conversational continuity. A browser refresh itself, manual approvals, physical phone access and OS process-tree cleanup are not established by screenshots. The stop screenshot showed a nonzero intentional exit incorrectly labelled failed; the patched backend now records stopping/stopped and rejects input while stopping. Genuine unrequested nonzero exits remain failed; historical records are preserved.


## Live external attachment and cross-platform PWA — 1 November 2026

### Implemented and fixture-tested

- Owned loopback OpenCode listener discovery (macOS/lsof; Windows/CIM SID checks), literal-IP URL validation, no redirects/DNS/proxies, bounded JSON responses, server health/schema and exact native workspace/ID checks. Only owner devices can register or attach sources. Credentials are excluded from returned data, process arguments and release packages. Worker startup configuration now travels on its stdin pipe.
- A real `opencode attach` frontend to the same external backend/native session. Detach is distinct from stopping an owned agent; it never sends a shutdown request to the external server.
- Optional read-only Terminal.app history with foreground/user/tty/start/cwd identity checks before and after each read. No shell input, resize or process termination is implemented for these views. Sandbox process inspection prevents a real Terminal.app test here; Automation permissions were not changed.
- PWA install guidance for iPhone/iPad, Android and desktop, deferred install prompts, standalone detection, offline/reconnect status and intentional service-worker updates. Public shell caching excludes all API/private terminal/project data.
- Optional Windows ConPTY adapter, native-executable-only launch, bounded Unicode input/output, resize/shutdown, private configuration pipe, Windows lock and setup/launcher scripts. Ten contract fixtures pass. Actual Windows execution, process-tree cleanup, installer and platform-specific locking/listener enumeration require Windows. Windows project-file APIs deliberately fail closed pending verified reparse-point handling; .cmd/.bat/.ps1 agent shims are rejected.
- Source allowlist release packaging excludes data directories, credentials, environment files, logs and hidden assets. Public portal navigation rejects owner tokens, passwords, paths and non-HTTPS destinations.

### Real installed OpenCode server test

The modern binary at `~/.opencode/bin/opencode` was started as a separate, password-protected loopback server in an isolated disposable XDG workspace. A native empty conversation was created using its supported API; no model prompt or tool execution was requested. Aterus discovered the exact session, launched the supported attach CLI in a real PTY, answered terminal color negotiations and captured **4,034 output bytes**. The attached frontend was running before detach and recorded **detached** afterward. The original server remained alive and the exact native session remained present after detachment. The test's owned server and frontend were then cleaned up. This proves native server/session attachment and frontend detachment, not a model exchange or real browser rendering of that attached session.

The old PATH-resolved Go binary remains available; no global executable was replaced. `--opencode-bin` selects an explicit modern executable. Aterus keeps ordinary trust/approval settings.

### Latest checks

`python3 -m unittest discover -s tests -v`: **50 passed / 1 native Windows skip**. A PTY fixture initially timed out because select() was polling the descriptor while Python buffered a later output event; that fixture now uses unbuffered pipes. Its focused rerun and the complete 51-test rerun pass. No runtime signal handling was changed to mask the failure.

`node tests/test_browser_glue.cjs`, `node tests/test_pwa.cjs`, portal navigation/link fixtures and JavaScript syntax checks: **passed**. These do not constitute a rendered DOM or physical-device test.

### Public distribution

The download/connect portal is published at https://aterus.pages.dev/ (formerly https://aterus.onrender.com/, and before that https://aterus-connect.allaboutaryan2.chatgpt.site). Sites reports successful production deployment and public access. It contains only a source-allowlisted desktop host package, public setup notes and a host-origin navigation form. It neither runs desktop agents nor proxies user messages. Each recipient must run their own desktop host, configure a reachable trusted HTTPS route and pair their own devices. No desktop listener was exposed publicly, no tunnel/provider/account permission was activated, and no owner credential or session database was published.

### Remaining gates

Physical iPhone/Android installation, Windows native execution, public-HTTPS pairing on an actual device, Wi-Fi/cellular reachability, shared-session approvals/model work and arbitrary non-server terminal control remain unverified/unsupported as documented in CONNECT.md. Background push and a managed multi-user relay remain unimplemented. A public download page is not a central agent-hosting service.

Public-page inspection through the web-reader tool was unavailable after deployment. Publication/public audience is confirmed by the Sites deployment result; rendered browser QA of the new portal remains unverified.

## Desktop / phone connection milestone (2026-11-02)

Implemented a desktop workspace chooser, per-user Aterus data, opt-in sign-in startup, bundled macOS arm64 connector, explicit temporary HTTPS activation, local QR generation and pending phone pairing requiring desktop verification/approval. Pair requests expire, secrets remain in memory, and tokens are issued once after approval. Connection shutdown clears pairing state. PWA installation guidance and reconnect/update behavior are included.

Validation: 88 Python tests: 87 passed, 1 native Windows skip. Three JavaScript fixture suites passed. Packaged Mac app self-test returned HTTP shell 200, unauthenticated API 401 and local QR output with connector present; no tunnel started. Frozen worker real PTY execution also passed. No physical phone, native Windows GUI, QR scan, actual tunnel route or background notification test has passed. The Apple Silicon app is a development build, without Developer ID signing/notarization. Stable managed relay, signed automatic native updates, arbitrary external-terminal control and background push remain gaps.

## Mobile layout and public hosting work

The source PWA now tracks the visual viewport when the phone keyboard opens, respects screen safe areas, and keeps terminal input and horizontally scrollable 44px keyboard controls reachable. Existing JavaScript fixtures pass with a simulated 360px viewport; physical phone rendering remains unverified. The rebuilt native Mac app self-test again returned shell 200 / unpaired API 401 with no tunnel activation.

The public portal source is prepared for Vercel, with an installable public launcher, original responsive layout and public-only offline caching. A separate Render public release/health service and five-minute UptimeRobot provisioning script are available. These are not a centralized multi-user session relay; users still connect to their own paired HTTPS host. Permanent Vercel/Render deployment and UptimeRobot activation require provider account access.

## Security patch candidate — verification blocked

Eight independent static security reviews reported three low-severity issues: unbounded HTTP worker/body resources before pairing; persisted sessions exposing files outside a later-selected workspace; and invalid pairing attempts exhausting a shared quota for valid code holders. The review explicitly leaves native binary internals and the full minified terminal implementation partially unaudited.

This branch contains a candidate patch: authenticate protected POSTs before body reads; reject non-API POSTs without body reads; cap global/per-connection-client workers with an absolute header/body deadline; serialize large upload parsing; reauthorize saved sessions against the active workspace; pin project directory descriptors for listing, preview, download and upload; and let valid active pairing codes proceed despite invalid-attempt throttling. Session history stays stored and becomes accessible when its workspace is selected again.

Python AST parsing, JavaScript syntax and the unchanged public portal/backend/monitor fixtures pass. Host security regressions have NOT run: Docker API access failed with permission denied at the user Docker socket (~/.docker/run/docker.sock). Applicable AGENTS.md requires vulnerability reproductions in isolated Docker. The security outcome is BLOCKED pending dynamic verification, not verified fixed. Existing published download binaries are not replaced by this candidate.

Run from the repository root with authorized Docker access:

```sh
docker build -f host/Dockerfile.security -t aterus-security-check .
docker run --rm --network none --read-only --tmpfs /tmp:rw,nosuid,nodev,size=256m --cap-drop ALL --security-opt no-new-privileges --pids-limit 128 --memory 512m --cpus 2 aterus-security-check
```

The image copies only host source, runs without host mounts or credentials, and uses an unprivileged container user. Tests cover valid pairing after invalid traffic, aliases, single-use codes, workspace changes, descriptor-based directory-swap rejection, early body rejection, upload-slot release, worker admission, trickled header/body deadlines and normal requests after cleanup. These tests remain unexecuted in this session.

### First user-run Docker result and fixture correction

The supplied container output ran 98 tests: 91 passed, 5 failed, 1 errored, and the native Windows test was skipped. Seven of the eight security regressions passed; the upload-budget case errored because its assertion expected dispatch() to return a tuple on the exception path, although the handler sends its error response and returns None. That assertion now checks the captured reply status.

The five failures involved executable test fixtures in /tmp, consistent with a noexec temporary mount. Fixtures now use the container's existing executable Python interpreter; executable-discovery fixtures reference that interpreter, with a separate non-executable-file negative control. The real helper lifecycle fixture still launches and stops an owned child, but reads the fixture script as interpreter data. Application executable checks and container mount/capability/network restrictions are not changed.

These harness corrections have passed syntax and whitespace checks only. The corrected 98-test suite has not yet been rerun successfully. Docker API access is still denied to the assistant session. Run `bash scripts/check-security.sh` from the repository root; it preserves the existing isolated container restrictions, records output to the ignored security-test-results.txt file, and preserves the Docker test exit status. Do not merge or replace the published build until the corrected run passes.

### Second user-run Docker result

The saved security-test-results.txt reports 98 tests: 96 passed, 1 errored, and 1 native Windows skip. All eight security regression tests passed. The remaining stop-session error came from another temporary executable fixture exiting before the test could stop it. This fixture now launches through the existing executable Python interpreter and waits for its explicit ready output before testing stop behavior. Container restrictions and application behavior remain unchanged. The corrected complete suite still needs a passing rerun before merge/release.
