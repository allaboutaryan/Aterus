import type { APIRoute } from "astro";

import { buildT3ProjectFileJsonSchema } from "@aterus/shared/aterusProjectFile";

export const GET: APIRoute = () =>
  new Response(`${JSON.stringify(buildT3ProjectFileJsonSchema(), null, 2)}\n`, {
    headers: { "Content-Type": "application/json" },
  });
