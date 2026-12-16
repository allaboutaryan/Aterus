// README and website images: `npm run media`. The same safe harness as the end-to-end tests
// (127.0.0.1, throwaway data, a stand-in agent, no tunnel), with made-up demo projects.
// Raw captures go to .artifacts/media; scripts/encode-media.py turns them into docs/media.
import {defineConfig} from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: /media\.shots\.mjs$/,
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 180_000,
  expect: {timeout: 15_000},
  outputDir: '../.artifacts/media/test-results',
  reporter: [['list']],
  // No traces or videos: they would record the one-use owner link and pairing codes.
  // Captured at 2x so a crop of the real app stays sharp where the website draws it. The
  // README and docs images are scaled back to 1x by scripts/encode-media.py; only the website
  // crops keep the extra pixels.
  use: {browserName: 'chromium', headless: true, trace: 'off', screenshot: 'off', actionTimeout: 15_000,
    viewport: {width: 1440, height: 900}, deviceScaleFactor: 2},
  projects: [
    {name: 'light', use: {colorScheme: 'light'}},
    {name: 'dark', use: {colorScheme: 'dark'}},
  ],
});
