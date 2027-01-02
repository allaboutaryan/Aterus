import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import {
  AterusProjectFile,
  ATERUS_PROJECT_FILE_SCHEMA_URL,
} from "@aterus/contracts/aterusProjectFile";

import { fromLenientJson } from "./schemaJson.ts";

export const AterusProjectFileFromJson = fromLenientJson(AterusProjectFile);

const decodeAterusProjectFile = Schema.decodeExit(AterusProjectFileFromJson);

export function parseAterusProjectFile(contents: string): AterusProjectFile | null {
  const decoded = decodeAterusProjectFile(contents);
  return Exit.isSuccess(decoded) ? decoded.value : null;
}

export function buildAterusProjectFileJsonSchema(): Record<string, unknown> {
  const document = Schema.toJsonSchemaDocument(AterusProjectFile, { onExcessProperty: "error" });
  const jsonSchema: Record<string, unknown> = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: ATERUS_PROJECT_FILE_SCHEMA_URL,
    ...document.schema,
  };
  if (document.definitions && Object.keys(document.definitions).length > 0) {
    jsonSchema.$defs = document.definitions;
  }
  return jsonSchema;
}
