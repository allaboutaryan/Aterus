import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import {
  ATERUS_PROJECT_FILE_NAME,
  type AterusProjectFile,
} from "@aterus/contracts/aterusProjectFile";
import { AterusProjectFileFromJson } from "@aterus/shared/aterusProjectFile";

const decodeAterusProjectFileJson = Schema.decodeEffect(AterusProjectFileFromJson);

export class AterusProjectFileLoadError extends Schema.TaggedError<AterusProjectFileLoadError>()(
  "AterusProjectFileLoadError",
  {
    operation: Schema.Literals(["read", "decode"]),
    workspaceRoot: Schema.String,
    filePath: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to ${this.operation} ${ATERUS_PROJECT_FILE_NAME} at ${this.filePath}.`;
  }
}

export class AterusProjectFileLoader extends Context.Service<
  AterusProjectFileLoader,
  {
    /** Never fails; missing/unreadable/invalid files return none, with warnings for invalid files. */
    readonly load: (workspaceRoot: string) => Effect.Effect<Option.Option<AterusProjectFile>>;
  }
>()("aterus/project/AterusProjectFileLoader") {}

const logAterusProjectFileLoadError = (error: AterusProjectFileLoadError) =>
  Effect.logWarning(error).pipe(
    Effect.annotateLogs({
      operation: error.operation,
      workspaceRoot: error.workspaceRoot,
      filePath: error.filePath,
      errorTag: error._tag,
    }),
  );

/** @public */
export const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const load: AterusProjectFileLoader["Service"]["load"] = Effect.fn(
    "AterusProjectFileLoader.load",
  )(function* (workspaceRoot) {
    const filePath = path.join(workspaceRoot, ATERUS_PROJECT_FILE_NAME);
    const raw = yield* fileSystem.readFileString(filePath).pipe(
      Effect.asSome,
      Effect.catchTags({
        PlatformError: (error) =>
          error.reason._tag === "NotFound"
            ? Effect.succeed(Option.none<string>())
            : logAterusProjectFileLoadError(
                new AterusProjectFileLoadError({
                  operation: "read",
                  workspaceRoot,
                  filePath,
                  cause: error,
                }),
              ).pipe(Effect.as(Option.none<string>())),
      }),
    );
    if (Option.isNone(raw)) {
      return Option.none<AterusProjectFile>();
    }
    return yield* decodeAterusProjectFileJson(raw.value).pipe(
      Effect.asSome,
      Effect.catchTags({
        SchemaError: (error) =>
          logAterusProjectFileLoadError(
            new AterusProjectFileLoadError({
              operation: "decode",
              workspaceRoot,
              filePath,
              cause: error,
            }),
          ).pipe(Effect.as(Option.none<AterusProjectFile>())),
      }),
    );
  });

  return AterusProjectFileLoader.of({ load });
});

export const layer = Layer.effect(AterusProjectFileLoader, make);
