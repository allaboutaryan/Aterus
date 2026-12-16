// End-to-end tests: `npm run test:e2e:install` once (Chromium into node_modules/.cache), then
// `npm run test:e2e`. Each test starts its own host on 127.0.0.1; they run one at a time.
import {defineConfig} from '@playwright/test';

const desktop = {viewport: {width: 1440, height: 900}};
const phone = {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true, deviceScaleFactor: 2};
const small = {...phone, viewport: {width: 360, height: 740}};
const RESULTS = '../.artifacts/' + (process.env.ATERUS_E2E_PHASE || 'phase-7');

export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.mjs$/,
  // The real-tunnel test is opt-in (`npm run test:tunnel`): it needs the internet and it turns
  // phone access on, so it never joins the default run.
  testIgnore: /tunnel\.spec\.mjs$/,
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 120_000,
  expect: {timeout: 15_000},
  outputDir: RESULTS + '/test-results',
  reporter: [['list'], ['json', {outputFile: RESULTS + '/results.json'}]],
  // No traces: they would record the one-use owner link and pairing codes.
  use: {browserName: 'chromium', headless: true, trace: 'off', screenshot: 'only-on-failure', actionTimeout: 15_000},
  projects: [
    {name: '1440-light', use: {...desktop, colorScheme: 'light'}},
    {name: '1440-dark', use: {...desktop, colorScheme: 'dark'}},
    {name: '390-light', use: {...phone, colorScheme: 'light'}},
    {name: '390-dark', use: {...phone, colorScheme: 'dark'}},
    {name: '360-light', use: {...small, colorScheme: 'light'}},
    {name: '360-dark', use: {...small, colorScheme: 'dark'}},
  ],
});
