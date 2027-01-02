import { describe, expect, it } from "vite-plus/test";

import {
  ATERUS_MCP_TOOL_NAMES,
  resolveAterusMcpSummaryAction,
  resolveAterusMcpToolPresentation,
} from "./aterusMcpToolPresentation.ts";

describe("resolveAterusMcpToolPresentation", () => {
  it("recognizes every Aterus tool across provider prefixes and completion suffixes", () => {
    for (const tool of ATERUS_MCP_TOOL_NAMES) {
      const presentation = resolveAterusMcpToolPresentation(tool);
      for (const prefix of [
        "mcp__aterus-code__",
        "mcp__aterus_code__",
        "mcp__aterus__",
        "Aterus-code.",
        "aterus.",
        "aterus-code-direct.",
        "mcp__aterus_code_direct__",
        "aterus_code/",
        "aterus:",
        "mcp_aterus-code_",
        "Aterus ",
        "aterus-code · ",
      ]) {
        expect(resolveAterusMcpToolPresentation(`${prefix}${tool} completed`), tool).toEqual(
          presentation,
        );
      }
      expect(resolveAterusMcpToolPresentation(`mcp__another-server__${tool}`), tool).toBeNull();
    }
  });
});

describe("resolveAterusMcpSummaryAction", () => {
  it("summarizes an action tool by the action each call ran", () => {
    expect(
      resolveAterusMcpSummaryAction("mcp__aterus-code__aterus_queue", { action: "list" }),
    ).toBe("queue-list");
    expect(resolveAterusMcpSummaryAction("aterus_queue", { action: "edit" })).toBe("queue-edit");
    expect(resolveAterusMcpSummaryAction("aterus_thread_transfer", { action: "status" })).toBe(
      "thread-transfers",
    );
    expect(resolveAterusMcpSummaryAction("aterus_thread_configure", {})).toBe(
      "thread-configuration",
    );
    expect(
      resolveAterusMcpSummaryAction("aterus_thread_configure", {
        toolName: "aterus_thread_configure",
        args: { modelSelection: { provider: "codex", model: "gpt-5" } },
      }),
    ).toBe("thread-configure");
    expect(resolveAterusMcpSummaryAction("schedule_task", { scheduledTaskId: "task-1" })).toBe(
      "schedule-update",
    );
    expect(resolveAterusMcpSummaryAction("delegate_task", { task: "x" })).toBe("delegate");
  });
});
