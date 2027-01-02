import { resolveFilesystemReadAccess } from "@aterus/client-runtime/state/filesystem";
import { isScratchProject } from "@aterus/client-runtime/state/projects";
import type { EnvironmentProject } from "@aterus/client-runtime/state/shell";
import type { ProjectReadFileResult } from "@aterus/contracts/project";
import { DEFAULT_SERVER_SETTINGS } from "@aterus/contracts/settings";
import { ATERUS_PROJECT_FILE_NAME } from "@aterus/contracts/aterusProjectFile";
import { resolveNewThreadEnvMode, resolveProjectSettings } from "@aterus/shared/projectSettings";
import { parseAterusProjectFile } from "@aterus/shared/aterusProjectFile";

import { useMessages } from "gt-react-native";

import { useEnvironmentServerConfig } from "../../state/entities";
import { useEnvironmentConnection } from "../../state/presentation";
import { useProjectHasThreads } from "../../state/project-has-threads";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { environmentSession } from "../../state/session";

/**
 * A project's new-task defaults: server settings merged with its aterus.json. The
 * new-task flow and the home pending-drafts list both read the default
 * workspace mode here, so a draft that never picked one shows what it sends.
 * Every read is a shared per-environment or per-project atom.
 */
export function useNewTaskProjectDefaults(project: EnvironmentProject | null) {
  const m = useMessages();
  const serverConfig = useEnvironmentServerConfig(project?.environmentId ?? null);
  const isScratch =
    project !== null && isScratchProject(project, serverConfig?.scratchWorkspaceRoot);
  const hasWorkspace = project !== null && project.workspaceRoot !== "";
  const fileAccessSession = useEnvironmentQuery(
    hasWorkspace ? environmentSession.sessionStateAtom(project.environmentId) : null,
  );
  const fileEnvironment = useEnvironmentConnection(project?.environmentId ?? null);
  const fileAccess = resolveFilesystemReadAccess(
    {
      isCatalogReady: fileEnvironment.isReady,
      connection: fileEnvironment.connection,
      session: fileAccessSession.data,
      sessionError: fileAccessSession.error,
    },
    m,
  );
  const fileAccessPending = hasWorkspace && fileAccess.isPending;
  const aterusProjectFileQuery = useEnvironmentQuery(
    fileAccess.canReadFiles && hasWorkspace
      ? projectEnvironment.readFile({
          environmentId: project.environmentId,
          input: {
            cwd: project.workspaceRoot,
            relativePath: ATERUS_PROJECT_FILE_NAME,
            allowMissing: true,
          },
        })
      : null,
  );
  const aterusProjectFileData = aterusProjectFileQuery.data as ProjectReadFileResult | null;
  const aterusProjectFile =
    aterusProjectFileData === null ||
    aterusProjectFileData.exists === false ||
    aterusProjectFileData.truncated
      ? null
      : parseAterusProjectFile(aterusProjectFileData.contents);
  const projectSettings = resolveProjectSettings(
    serverConfig?.settings ?? DEFAULT_SERVER_SETTINGS,
    project?.id ?? null,
    project,
    aterusProjectFile,
  );
  const projectHasThreads = useProjectHasThreads(project);
  const defaultWorkspaceMode = isScratch
    ? "local"
    : resolveNewThreadEnvMode({
        projectSettings,
        workspaceRoot: project?.workspaceRoot ?? null,
        newProjectsRoot: serverConfig?.newProjectsRoot,
        projectHasThreads,
      });
  // While aterus.json loads, the environment default is provisional; aterus.json may replace it.
  const defaultWorkspaceModeSettled =
    projectSettings.sources.defaultThreadEnvMode !== "environment" ||
    (!aterusProjectFileQuery.isPending && !fileAccessPending);
  const retryFailedProjectFile = () => {
    if (aterusProjectFileQuery.error !== null && !aterusProjectFileQuery.isPending) {
      aterusProjectFileQuery.refresh();
    }
  };
  return {
    serverConfig,
    isScratch,
    projectSettings,
    defaultWorkspaceMode,
    defaultWorkspaceModeSettled,
    retryFailedProjectFile,
  };
}
