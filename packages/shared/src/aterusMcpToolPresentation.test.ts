import { describe, expect, it } from "vite-plus/test";

import {
  ATERUS_MCP_TOOL_NAMES,
  resolveT3McpSummaryAction,
  resolveT3McpToolPresentation,
} from "./aterusMcpToolPresentation.ts";

describe("resolveT3McpToolPresentation", () => {
  it("recognizes every Aterus tool across provider prefixes and completion suffixes", () => {
    for (const tool of ATERUS_MCP_TOOL_NAMES) {
      const presentation = resolveT3McpToolPresentation(tool);
      for (const prefix of [
        "mcp__aterus-code__",
        "mcp__t3_code__",
        "mcp__aterus__",
        "Aterus-code.",
        "aterus.",
        "aterus-code-direct.",
        "mcp__t3_code_direct__",
        "t3_code/",
        "aterus:",
        "mcp_aterus-code_",
        "Aterus ",
        "aterus-code · ",
      ]) {
        expect(resolveT3McpToolPresentation(`${prefix}${tool} completed`), tool).toEqual(
          presentation,
        );
      }
      expect(resolveT3McpToolPresentation(`mcp__another-server__${tool}`), tool).toBeNull();
    }
  });
});

describe("resolveT3McpSummaryAction", () => {
  it("summarizes an action tool by the action each call ran", () => {
    expect(resolveT3McpSummaryAction("mcp__aterus-code__t3_queue", { action: "list" })).toBe(
      "queue-list",
    );
    expect(resolveT3McpSummaryAction("t3_queue", { action: "edit" })).toBe("queue-edit");
    expect(resolveT3McpSummaryAction("t3_thread_transfer", { action: "status" })).toBe(
      "thread-transfers",
    );
    expect(resolveT3McpSummaryAction("t3_thread_configure", {})).toBe("thread-configuration");
    expect(
      resolveT3McpSummaryAction("t3_thread_configure", {
        toolName: "t3_thread_configure",
        args: { modelSelection: { provider: "codex", model: "gpt-5" } },
      }),
    ).toBe("thread-configure");
    expect(resolveT3McpSummaryAction("schedule_task", { scheduledTaskId: "task-1" })).toBe(
      "schedule-update",
    );
    expect(resolveT3McpSummaryAction("delegate_task", { task: "x" })).toBe("delegate");
  });
});
