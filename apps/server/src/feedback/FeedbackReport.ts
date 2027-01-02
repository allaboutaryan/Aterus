import { AgentFeedbackKind, AgentFeedbackTrace } from "@aterus/contracts/agentFeedback";
import { resolveAterusMcpToolId } from "@aterus/shared/aterusMcpToolPresentation";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

// Code points, as the scrubber caps them, so a valid input stays a valid report after redaction.
const FeedbackText = Schema.String.check(Schema.isMaxCodePoints(300));

/** Turns the outline of a requested report covers at least. */
export const FEEDBACK_TRACE_TURNS = 5;

const reportFields = {
  kind: AgentFeedbackKind,
  subject: Schema.String.annotate({
    description: "Aterus tool name, `aterus` command, or `general`.",
  }),
  expected: FeedbackText,
  actual: FeedbackText,
  workaround: FeedbackText.annotate({ description: "What you did instead, or empty." }),
  // Annotate before the default: an annotation after it never reaches the JSON schema.
  userRequested: Schema.Boolean.annotate({ description: "The user asked for this report." }).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(false)),
  ),
};

export const FeedbackInput = Schema.Struct({
  ...reportFields,
  turns: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))
    .annotate({
      description: "How many recent turns, counting this one, the problem spans.",
    })
    .pipe(Schema.withDecodingDefaultKey(Effect.succeed(1))),
});

export const FeedbackTrace = AgentFeedbackTrace;
export type FeedbackTrace = AgentFeedbackTrace;

const storedFields = {
  id: Schema.String,
  threadId: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  source: Schema.Literals(["mcp", "cli"]),
  sent: Schema.Boolean,
};

export const FeedbackReport = Schema.Struct({
  ...reportFields,
  ...storedFields,
  trace: Schema.NullOr(FeedbackTrace),
});

export const automaticFeedbackNote = (sent: boolean) =>
  sent
    ? "Queued metadata for delivery, including kind and subject. The report text (expected, actual, workaround), threadId, id and createdAt stayed local. No conversation was sent."
    : "Saved locally. Nothing was sent.";

/** The local report and delivery status for automatic feedback. */
export const FeedbackSubmitResult = Schema.Struct({
  ...reportFields,
  ...storedFields,
  note: Schema.optionalKey(Schema.String),
  trace: Schema.NullOr(FeedbackTrace.mapFields(Struct.omit(["entries"]))),
});

export const FEEDBACK_AWAITING_APPROVAL_NOTE =
  "The user sees this report in a card and chooses there whether to send it and whether to include the conversation. Nothing is sent until they do, and you will not learn their choice. Do not wait for it or send it another way. Call again only if the user asks to change it; that shows a new card.";

/** What `aterus_feedback` answers for a requested report: shown to the user, not yet sent. */
export const FeedbackAwaitingApproval = Schema.Struct({
  status: Schema.Literal("awaiting_approval"),
  note: Schema.String,
});
export type FeedbackAwaitingApproval = typeof FeedbackAwaitingApproval.Type;

export const FEEDBACK_OFF_MESSAGE =
  "Agent feedback is off. Turn it on in Aterus under Settings > Maintenance, then try again.";

export class FeedbackOffError extends Schema.TaggedError<FeedbackOffError>()(
  "FeedbackOffError",
  {},
) {
  override get message() {
    return FEEDBACK_OFF_MESSAGE;
  }
}

export type FeedbackSource = "mcp" | "cli";

// Requested reports count when their card is shown, unprompted ones when stored.
export const MAX_REPORTS_PER_TURN = 3;
// Reports from no turn, such as `aterus feedback`, have no turn to count in.
export const MAX_REPORTS_OUTSIDE_TURNS_PER_HOUR = 10;

// One machine sends a problem (a subject and the failed call it follows) once in this long, so a
// day's reports of a problem count machines. Repeats are kept here and not sent.
export const REPEAT_REPORT_WINDOW_HOURS = 24;

export class FeedbackLimitError extends Schema.TaggedError<FeedbackLimitError>()(
  "FeedbackLimitError",
  { scope: Schema.Literals(["turn", "hour", "cards"]) },
) {
  override get message() {
    switch (this.scope) {
      case "turn":
        return `This turn already sent ${MAX_REPORTS_PER_TURN} agent feedback reports; nothing was sent.`;
      case "cards":
        return `This turn already showed the user ${MAX_REPORTS_PER_TURN} agent feedback reports to approve; nothing was shown.`;
      case "hour":
        return `This machine already sent ${MAX_REPORTS_OUTSIDE_TURNS_PER_HOUR} agent feedback reports outside a turn in the last hour; nothing was sent.`;
    }
  }
}

export class FeedbackNotRequestedError extends Schema.TaggedError<FeedbackNotRequestedError>()(
  "FeedbackNotRequestedError",
  { source: Schema.Literals(["mcp", "cli"]) },
) {
  override get message() {
    return this.source === "cli"
      ? "Agent feedback is set to When I ask: ask your agent in a thread to send it, so you can approve what is sent."
      : "Agent feedback is set to When I ask: send a report only when the user asks for one.";
  }
}

export class FeedbackStorageError extends Schema.TaggedError<FeedbackStorageError>()(
  "FeedbackStorageError",
  { cause: Schema.Defect() },
) {
  override get message() {
    return "Could not save agent feedback.";
  }
}

/** The MCP client label `aterus feedback` signs in with, so its reports count as `cli`. */
export const FEEDBACK_CLI_CLIENT_LABEL = "aterus feedback cli";

/** Listed `aterus` command paths a report may name. */
const ATERUS_CLI_COMMANDS: ReadonlyArray<string> = [
  "aterus",
  "aterus help",
  "aterus serve",
  "aterus app",
  "aterus pair",
  "aterus auth",
  "aterus auth connect-device",
  "aterus auth connect-device approve",
  "aterus auth connect-device list",
  "aterus auth connect-device revoke",
  "aterus auth pairing",
  "aterus auth pairing create",
  "aterus auth pairing list",
  "aterus auth pairing revoke",
  "aterus auth session",
  "aterus auth session issue",
  "aterus auth session list",
  "aterus auth session revoke",
  "aterus environment",
  "aterus environment name",
  "aterus environment link",
  "aterus environment list",
  "aterus environment unlink",
  "aterus mcp",
  "aterus mcp url",
  "aterus browser",
  "aterus browser open",
  "aterus browser setup",
  "aterus project",
  "aterus project add",
  "aterus project remove",
  "aterus project rename",
  "aterus thread",
  "aterus thread list",
  "aterus thread start",
  "aterus thread send",
  "aterus thread show",
  "aterus thread configure",
  "aterus thread settle",
  "aterus thread unsettle",
  "aterus usage",
  "aterus usage limits",
  "aterus usage tokens",
  "aterus usage cost",
  "aterus feedback",
  "aterus feedback list",
  "aterus workflow",
  "aterus workflow start",
  "aterus workflow list",
  "aterus workflow show",
  "aterus workflow resume",
  "aterus workflow cancel",
  "aterus workflow signal",
  "aterus workflow withdraw",
  "aterus workflow questions",
  "aterus workflow hooks",
  "aterus workflow store",
  "aterus workflow store list",
  "aterus workflow store set",
  "aterus workflow store delete",
  "aterus up",
  "aterus status",
  "aterus service",
  "aterus service install",
  "aterus service restart",
  "aterus service uninstall",
  "aterus service status",
  "aterus service protect",
  "aterus update",
  "aterus install",
  "aterus uninstall",
  "aterus theme",
  "aterus theme set",
  "aterus theme clear",
  "aterus theme show",
  "aterus trace",
  "aterus trace summary",
  "aterus doctor",
  "aterus policy",
  "aterus policy show",
  "aterus policy check",
  "aterus policy templates",
  "aterus policy settings",
  "aterus policy sign",
  "aterus triage",
  "aterus connect",
  "aterus connect link",
  "aterus connect login",
  "aterus connect logout",
  "aterus connect publish",
  "aterus connect request",
  "aterus connect request status",
  "aterus connect request cancel",
  "aterus connect status",
  "aterus connect unlink",
];

export type FeedbackInput = typeof FeedbackInput.Type;
export type FeedbackReport = typeof FeedbackReport.Type;

// The shared resolver knows the presented tools; the prefix covers the rest, such as these.
// Codex also registers `aterus-code-direct` for Aterus tools it keeps out of Code Mode.
const ATERUS_PREFIX = /^(?:mcp[-_]{1,2})?aterus[-_]?code(?:[-_]direct)?(?:_{1,2}|[.:/])/iu;

/** The bare name of a registered Aterus tool however a provider prefixed it, else undefined. */
export const resolveAterusToolName = (name: string, toolNames: ReadonlyArray<string>) => {
  const tool = resolveAterusMcpToolId(name) ?? name.replace(ATERUS_PREFIX, "");
  if (toolNames.includes(tool)) return tool;
  // OpenCode 2 prefixes tools with `aterus-code-<thread>_`, underscores and all: the longest name wins.
  if (!/^aterus-code-/iu.test(name)) return undefined;
  return toolNames
    .filter((candidate) => name.endsWith(`_${candidate}`))
    .toSorted((a, b) => b.length - a.length)[0];
};

/**
 * The stored subject: an Aterus tool, a `aterus` command, or `general` for anything else. An agent names
 * what it had trouble with, such as a bundled CLI; refusing that loses the report, and storing it
 * would send its free text.
 */
export const resolveFeedbackSubject = (value: string, toolNames: ReadonlyArray<string>) => {
  const subject = value.trim();
  if (ATERUS_CLI_COMMANDS.includes(subject)) return subject;
  return resolveAterusToolName(subject, toolNames) ?? "general";
};
