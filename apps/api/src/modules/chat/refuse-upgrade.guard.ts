import { defineMiddleware } from "hono/handler";

import type { AppEnv } from "#src/common/app-env.ts";

/**
 * An agent accepts a WebSocket upgrade on any path that reaches it, past the socket route's guards.
 * https://github.com/cloudflare/agents/blob/agents@0.37.1/docs/agents/lifecycle.md
 */
export const refuseUpgradeGuard = defineMiddleware<AppEnv>(async (c, next) => {
  if (c.req.header("Upgrade")) return c.notFound();
  await next();
});
