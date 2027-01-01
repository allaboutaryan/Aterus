import * as Option from "effect/Option";

export type JoinPath = (first: string, ...segments: string[]) => string;

function normalizeConfiguredBaseDir(aterusHome: Option.Option<string>): Option.Option<string> {
  if (Option.isNone(aterusHome)) {
    return Option.none();
  }
  const trimmed = aterusHome.value.trim();
  return trimmed.length > 0 ? Option.some(trimmed) : Option.none();
}

export function resolveDesktopBaseDir(input: {
  readonly homeDirectory: string;
  readonly joinPath: JoinPath;
  readonly aterusHome: Option.Option<string>;
}): string {
  return Option.getOrElse(normalizeConfiguredBaseDir(input.aterusHome), () =>
    input.joinPath(input.homeDirectory, ".aterus"),
  );
}

export function resolveDesktopStateDir(input: {
  readonly baseDir: string;
  readonly isDevelopment: boolean;
  readonly joinPath: JoinPath;
  readonly aterusHome: Option.Option<string>;
}): string {
  const useDevSubdir =
    input.isDevelopment && Option.isNone(normalizeConfiguredBaseDir(input.aterusHome));
  return input.joinPath(input.baseDir, useDevSubdir ? "dev" : "userdata");
}
