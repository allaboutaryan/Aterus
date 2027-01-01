import type { APIRoute } from "astro";

import { buildAterusProjectFileJsonSchema } from "@aterus/shared/aterusProjectFile";

export const GET: APIRoute = () =>
  new Response(`${JSON.stringify(buildAterusProjectFileJsonSchema(), null, 2)}\n`, {
    headers: { "Content-Type": "application/json" },
  });
