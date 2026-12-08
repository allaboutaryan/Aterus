# Changelog

Notable changes to Aterus. The host version lives in `host/VERSION`. Earlier entries are kept as they were recorded at the time, so some describe environments or gaps that have since changed.

## Unreleased: revamp phase 1 (foundation)

### Security
- HTTP-level contract tests pin every host security invariant: owner bootstrap, pairing, request checks, response headers, workspace and file access, owner-only routes, service worker caching and direct agent execution.
- Parser-level rejections (for example 431) now carry the same security headers as every other response.
- Project file listings include only regular files; FIFOs and other special files are excluded.
- Non-owners receive 403 (not 400) from owner-only device routes.

### Changed
- `aterus.py` is split into `hub.py`, `http_server.py` and `routes.py`, with a route table that declares each route's access (public, device or owner). `aterus.py` remains the entry point and compatibility import.
- The dashboard is split into vanilla ES modules (`public/js`) and layered stylesheets (`public/css`: tokens, base, components, views). No bundler or runtime dependency is added.
- The phone-setup panel is static markup inside the Devices view instead of DOM injected at runtime.
- The service worker cache moves to `aterus-shell-v5` and removes `aterus-shell-v4` on activation.
- Static assets are served from an explicit allowlist with explicit content types.
- API errors are `{"error": message, "code": STABLE_CODE}`; HTTP statuses are unchanged.
- **Open Aterus** issues a fresh one-use owner credential each time and retires the previous unused one. A browser already signed in as owner keeps its device instead of creating another.
- The desktop host prefers port 4380 and falls back to a free port only when 4380 is busy.
- `host/VERSION` is the single version source for the macOS bundle, `dist/releases.json`, the website and the README.
- The Help and updates button opens https://aterus.onrender.com/. Repository links point to https://github.com/allaboutaryan/Aterus.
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
