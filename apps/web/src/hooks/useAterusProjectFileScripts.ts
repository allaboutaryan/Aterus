import type { EnvironmentId } from "@aterus/contracts/baseSchemas";
import {
  ATERUS_PROJECT_FILE_NAME,
  type AterusProjectFile,
  type AterusProjectFileScript,
} from "@aterus/contracts/aterusProjectFile";
import { parseAterusProjectFile } from "@aterus/shared/aterusProjectFile";

import { useProjectFileQuery } from "~/components/files/projectFilesQueryState";

const NO_SCRIPTS: ReadonlyArray<AterusProjectFileScript> = [];

export interface AterusProjectFileState {
  status: "loading" | "missing" | "invalid" | "valid";
  file: AterusProjectFile | null;
  scripts: ReadonlyArray<AterusProjectFileScript>;
  refresh: () => void;
}

export function useAterusProjectFileState(
  environmentId: EnvironmentId,
  cwd: string | null,
): AterusProjectFileState {
  const query = useProjectFileQuery(
    environmentId,
    cwd ?? "",
    ATERUS_PROJECT_FILE_NAME,
    cwd !== null,
  );
  const contents = query.data && !query.data.truncated ? query.data.contents : null;
  const isPending = query.isPending;
  const refresh = query.refresh;
  if (contents === null) {
    return {
      status: isPending ? "loading" : "missing",
      file: null,
      scripts: NO_SCRIPTS,
      refresh,
    } as const;
  }
  const file = parseAterusProjectFile(contents);
  if (file === null) {
    return { status: "invalid", file: null, scripts: NO_SCRIPTS, refresh } as const;
  }
  return { status: "valid", file, scripts: file.scripts ?? NO_SCRIPTS, refresh } as const;
}
