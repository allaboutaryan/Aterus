// Opt-in real-tunnel test: `npm run test:tunnel:install` once, then `npm run test:tunnel`.
// Unlike every other suite here it needs the internet and it turns phone access on, because
// that is the only way to see what a phone actually sees: a real Cloudflare Quick Tunnel in
// front of a real host. It is not part of `npm run test:e2e` and never runs in CI.
//
// Two phones, the two engines a phone can be: WebKit for an iPhone, Chromium for an Android.
// Each project runs the whole flow on its own host, one at a time, on a fresh tunnel.
import {defineConfig, devices} from '@playwright/test';

const RESULTS = '../.artifacts/tunnel';

export default defineConfig({
  testDir: '.',
  testMatch: /tunnel\.spec\.mjs$/,
  workers: 1,
  fullyParallel: false,
  retries: 0,
  // A new trycloudflare name can take over a minute to reach public DNS, and the host now
  // waits for it rather than handing out an address that does not answer yet.
  timeout: 420_000,
  expect: {timeout: 20_000},
  outputDir: RESULTS + '/test-results',
  reporter: [['list'], ['json', {outputFile: RESULTS + '/results.json'}]],
  // No traces: they would record the one-use owner link, the public address and pairing codes.
  use: {headless: true, trace: 'off', screenshot: 'only-on-failure', actionTimeout: 20_000},
  projects: [
    {name: 'iphone-webkit', use: {...devices['iPhone 13']}},
    // The whole browser, not Playwright's stripped headless shell: a phone runs a real Chrome,
    // and this is the one test here whose point is what a real phone does.
    {name: 'android-chromium', use: {...devices['Pixel 7'], channel: 'chromium'}},
  ],
});
