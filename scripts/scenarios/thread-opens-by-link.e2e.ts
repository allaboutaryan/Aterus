import { expect } from "e2e";

import { test, WEB } from "./aterus.ts";

test(
  "A seeded thread opens by its link and shows its history",
  WEB,
  async ({ aterus, app, screen }) => {
    const project = await aterus.project("demo");
    const thread = await aterus.thread({
      project,
      title: "Earlier work",
      messages: ["first", "second"],
    });
    await aterus.open(thread);

    await expect(screen.getByText("second fixture turn complete", { exact: false })).toBeVisible();
    await app.screenshot("thread");
  },
);
