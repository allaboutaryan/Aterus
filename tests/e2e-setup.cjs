'use strict';
// The end-to-end toolchain: Playwright is an exact-pinned dev dependency in the lockfile,
// npm never runs install scripts in this repo, browsers live only in the project's cache,
// and `npm test` and the Render build do not depend on any of it.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const pkg = JSON.parse(read('package.json'));
const lock = JSON.parse(read('package-lock.json'));
const PLAYWRIGHT = '1.65.2';
const BROWSERS = 'PLAYWRIGHT_BROWSERS_PATH=node_modules/.cache/ms-playwright';

assert.equal(pkg.devDependencies['@playwright/test'], PLAYWRIGHT, 'exact pin, no range');
for (const [name, version] of Object.entries(pkg.devDependencies)) assert.match(version, /^\d+\.\d+\.\d+$/, name + ' is exact-pinned');
assert.equal(pkg.dependencies, undefined, 'no runtime dependencies');
for (const name of ['@playwright/test', 'playwright', 'playwright-core']) {
  const entry = lock.packages['node_modules/' + name];
  assert(entry, name + ' is in the lockfile');
  assert.equal(entry.version, PLAYWRIGHT, name + ' version');
  assert.equal(entry.dev, true, name + ' is dev-only');
  assert.match(entry.integrity, /^sha512-/, name + ' has an integrity hash');
  assert.equal(entry.hasInstallScript, undefined, name + ' has no install script');
}
assert.equal(lock.packages[''].devDependencies['@playwright/test'], PLAYWRIGHT);

assert.match(read('.npmrc'), /^ignore-scripts=true$/m, 'npm never runs package install scripts here');

assert.equal(pkg.scripts.build, 'node check.cjs', 'Render build command unchanged');
assert.equal(pkg.scripts.start, 'node backend/server.cjs');
assert.doesNotMatch(pkg.scripts.test, /e2e|playwright/, 'npm test does not run the browser tests');
assert.equal(pkg.scripts['test:e2e'], 'node tests/e2e-setup.cjs && ' + BROWSERS + ' playwright test --config e2e/playwright.config.mjs');
assert.equal(pkg.scripts['test:e2e:install'], BROWSERS + ' playwright install chromium');
assert.match(read('.gitignore'), /^node_modules\/$/m, 'the browser cache is never committed');
// The host download packs only host/, and the website serves an explicit allowlist (tests/backend.cjs).
assert.doesNotMatch(read('host/release.py'), /e2e|playwright|node_modules/);
console.log('PASS: Playwright ' + PLAYWRIGHT + ' exact-pinned dev dependency, no install scripts, browsers in the project cache, npm test and Render build unchanged');
