import { expect } from "e2e";

import { test, WEB } from "./aterus.ts";

test("An invalid host filter keeps the Issues page open", WEB, async ({ aterus, app, browser }) => {
  await aterus.project("demo");
  await aterus.open("/issues?host=true");

  await app.screenshot("issues-invalid-host");
  await expect(browser.locator("h1")).toHaveText("Issues");
});
