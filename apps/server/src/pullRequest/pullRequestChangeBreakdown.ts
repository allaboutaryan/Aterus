import type { PullRequestChangeBreakdown } from "@aterus/contracts/pullRequest";
import { summarizeChangedFiles } from "@aterus/shared/changedFileKind";
import type { ProviderFileStats } from "@aterus/source-control-core/server/PullRequestProvider";

export function toChangeBreakdown(stats: ProviderFileStats): PullRequestChangeBreakdown {
  if (stats.truncated) return null;
  return summarizeChangedFiles(stats.files);
}
