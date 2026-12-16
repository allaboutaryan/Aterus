# Contributing to Aterus

Thank you for helping. Aterus runs coding agents on people's own computers and lets their phones reach them, so changes are held to a careful bar: tests first, security rules never weakened, and every claim in the docs true today.

By taking part you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).

## Ways to help

- **Report a bug** with the [bug form](https://github.com/allaboutaryan/Aterus/issues/new?template=bug_report.yml). Include your system, the Aterus version, the agent and its version, the steps, and the visible error.
- **Suggest a feature** with the [feature form](https://github.com/allaboutaryan/Aterus/issues/new?template=feature_request.yml). Describe the problem first, then the change you have in mind.
- **Report a security problem privately**, as described in [SECURITY.md](SECURITY.md). Never in a public issue.
- **Send a pull request.** For anything larger than a small fix, open an issue first so we can agree on the approach.

Never include owner links, pairing codes, device cookies, agent credentials, real paths from your computer or private project content in an issue, a log or a screenshot. Use made-up values.

## Set up

You need Node.js 22 or later, Python 3.10 or later, and Docker for the host's test suite.

```bash
git clone https://github.com/allaboutaryan/Aterus.git
cd Aterus
npm ci                    # dev tools only; npm never runs install scripts here (.npmrc)
npm test                  # website, browser and host fixture tests
npm run test:security     # host test suite in an isolated Docker container
npm run test:e2e:install  # once: Chromium into node_modules/.cache only
npm run test:e2e          # browser tests against a local host (127.0.0.1, fake agent, no tunnel)
```

Everything above runs offline and never turns phone access on. One suite does, on purpose, and
it is opt-in for that reason: `npm run test:tunnel` starts a real Cloudflare Quick Tunnel and
walks an emulated iPhone and an emulated Android phone through pairing and a live session over
it, reporting how long the phone waited for its first output. It needs the internet, so it is
not part of `npm test` or `npm run test:e2e`, and it is not run in CI.

```bash
npm run test:tunnel:install  # once: WebKit and Chromium into .artifacts/tunnel-browsers
npm run test:tunnel          # real Quick Tunnel; phone access is turned on and off again
```

Run the host from source with `python3 host/aterus.py --workspace /path/to/a/project`.

## Rules for changes

- **Tests first.** Add or change a test that fails without your change. Never weaken a check to make it pass.
- **Run the host tests only in the container.** `npm run test:security` runs them with no network, a read-only file system and every capability dropped. Do not loosen those options.
- **Keep the security model.** In particular:
  - The owner link is one-use and loopback-only.
  - Phones pair only with a 6-digit code approved on the computer.
  - Host and origin checks stay in one place.
  - The Content Security Policy allows no inline scripts and no remote assets.
  - File access stays inside workspaces and never follows links.
  - Owner-only routes stay owner-only.
  - The service worker caches only the public app.
  - Agents are started directly, never through a shell.
  - Phone access starts only when the user chooses it.
  - Error messages never contain raw paths or raw output.
- **No new runtime dependencies.** The host uses the Python standard library; push alerts are the one exception (`cryptography`, pinned by hash). The website server uses only Node.js.
- **No tracking, no remote assets** on the website or in the app.
- **After changing the app shell** (`host/public/`), run `node scripts/shell-digest.cjs` and commit the result.
- **After changing `backend/server.cjs` or `dist/published.json`**, run `node scripts/pages-files.cjs` and commit
  the result. Cloudflare Pages has no server: `dist/_headers`, `dist/_redirects`, `dist/healthz` and
  `dist/v1/releases` are how the static site answers the way the server does, and `tests/pages.cjs` fails if
  the two ever disagree.
- **Docs say only what is true today.** If something is planned, say so.

## Pull requests

1. Branch from `main`.
2. Keep each pull request to one topic, with tests.
3. Run `npm test` and `npm run test:security`. Run `npm run test:e2e` if you touched the app, and
   `npm run test:tunnel` if you touched phone access or live output.
4. Fill in the pull request template. Add screenshots for visible changes, using made-up data.
5. Add a line to [CHANGELOG.md](CHANGELOG.md) for anything users will notice.

## Images for the README

`npm run media` captures the README images from the same local test harness, with made-up projects and a stand-in agent. `scripts/encode-media.py` then writes `docs/media/`. It needs Pillow in a throwaway virtual environment; Aterus itself does not depend on it.

## The Mac download

The app ships ad-hoc signed. There is no Apple Developer account behind it, so macOS shows the
ordinary "unidentified developer" screen and the customer uses right-click -> Open, or **Open
Anyway** in System Settings. That signature seals every file inside `Aterus.app/Contents/`, and a
stale seal is worse than no signature at all: macOS then calls the app *damaged* and offers no way
past it.

So nothing inside the app may be changed in place. After any change under `host/public`, or a
version bump, run:

```sh
bash scripts/repack-mac-app.sh
```

It puts this tree's web files into the bundle, writes the version from `host/VERSION`, signs
ad-hoc as the last step once everything inside is final, and archives with `ditto` so the
signature, the symlinks and the file modes survive. It then re-reads the archive it produced and
verifies that copy, because the folder verifying is no proof the download does. macOS only.

Then update `size_bytes` and `sha256` in [release/releases.json](release/releases.json) and run
`npm test`. `tests/release.cjs` reads the signature's own seal out of the download and re-hashes
every sealed file, so it catches a broken seal on any machine, Linux included -- no `codesign`
needed.


## License

Aterus is available under either the MIT License or the Apache License 2.0, at your option. Unless you say otherwise, any contribution you submit is offered under the same terms, without additional conditions.
