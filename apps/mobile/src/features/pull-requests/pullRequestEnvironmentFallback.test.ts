import { describe, expect, it } from "vite-plus/test";
import type { EnvironmentProject } from "@aterus/client-runtime/state/models";
import type { EnvironmentConnectionPhase } from "@aterus/client-runtime/connection";
import { EnvironmentId } from "@aterus/contracts/baseSchemas";
import { pullRequestFallbackEnvironment } from "./pullRequestEnvironmentFallback";

const project = (environmentId: string, id: string, canonicalKey: string) =>
  ({
    environmentId,
    id,
    repositoryIdentity: { canonicalKey },
  }) as unknown as EnvironmentProject;

const projects = [
  project("laptop", "aterus", "github.com/allaboutaryan/Aterus"),
  project("desktop", "other", "github.com/pingdotgg/other"),
  project("server", "aterus-copy", "github.com/allaboutaryan/Aterus"),
];
const target = {
  environmentId: "laptop",
  projectId: "aterus",
  repository: "allaboutaryan/Aterus",
  host: "github.com",
};
const environment = (
  environmentId: string,
  connectionState: EnvironmentConnectionPhase = "connected",
  isEnabled = true,
) => ({ environmentId: EnvironmentId.make(environmentId), connectionState, isEnabled });

describe("pullRequestFallbackEnvironment", () => {
  it("moves to a connected copy of the repository when the original is down", () => {
    expect(
      pullRequestFallbackEnvironment(target, projects, [
        environment("desktop"),
        environment("server"),
      ]),
    ).toEqual({ environmentId: "server", projectId: "aterus-copy" });
  });

  it("stays put while the original is connected or nothing else holds the repository", () => {
    expect(
      pullRequestFallbackEnvironment(target, projects, [
        environment("laptop"),
        environment("server"),
      ]),
    ).toBe(null);
    expect(pullRequestFallbackEnvironment(target, projects, [environment("desktop")])).toBe(null);
  });
});
