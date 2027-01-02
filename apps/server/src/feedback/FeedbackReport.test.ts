import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Command from "effect/cli/Command";

import { makeCli } from "../binCli.ts";
import { resolveFeedbackSubject } from "./FeedbackReport.ts";

const listedPaths = (command: Command.Command.Any, prefix: string): ReadonlyArray<string> => {
  const path = prefix === "" ? command.name : `${prefix} ${command.name}`;
  return [
    path,
    ...command.subcommands.flatMap((group) =>
      group.commands
        .filter((child) => !child.unlisted)
        .flatMap((child) => listedPaths(child, path)),
    ),
  ];
};

describe("resolveFeedbackSubject", () => {
  it.effect("keeps every listed aterus command as the subject", () =>
    Effect.gen(function* () {
      const paths = listedPaths(yield* makeCli({ cloudEnabled: true }), "");
      expect(paths).toContain("aterus thread send");
      expect(paths.filter((path) => resolveFeedbackSubject(path, []) !== path)).toEqual([]);
    }),
  );

  it("resolves an unlisted Aterus tool under single- or double-underscore prefixes", () => {
    const tools = ["aterus_feedback", "tool_search", "tool_call"];
    for (const [name, subject] of [
      ["mcp_aterus-code_tool_search", "tool_search"],
      ["aterus-code_aterus_feedback", "aterus_feedback"],
      ["aterus-code-direct.tool_call", "tool_call"],
      ["mcp_aterus-code_not_a_tool", "general"],
      ["aterus-code-thread_1_not_a_tool", "general"],
    ] as const) {
      expect(resolveFeedbackSubject(name, tools), name).toBe(subject);
    }
  });
});
