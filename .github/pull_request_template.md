## What this changes

<!-- One topic per pull request. Link the issue it fixes, if any: Fixes #123 -->

## How it was tested

- [ ] A test fails without this change and passes with it
- [ ] `npm test`
- [ ] `npm run test:security` (host tests, isolated container)
- [ ] `npm run test:e2e`, if the app changed
- [ ] `node scripts/shell-digest.cjs`, if `host/public/` changed
- [ ] `node scripts/pages-files.cjs`, if `backend/server.cjs` or `dist/published.json` changed

## Checklist

- [ ] No security rule is weakened (owner link, pairing approval, host and origin checks, CSP, workspace boundaries, owner-only routes, service worker cache, direct agent start, opt-in tunnel, safe error text)
- [ ] No new runtime dependency, remote asset or tracking
- [ ] Docs and CHANGELOG say only what is true after this change
- [ ] Screenshots, logs and examples use made-up data: no owner links, pairing codes, credentials, real paths or private content

## Screenshots

<!-- For visible changes: before and after, light and dark, phone and computer if both changed. -->
