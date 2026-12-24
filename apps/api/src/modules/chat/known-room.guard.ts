import { defineMiddleware } from "hono/handler";

import type { AppEnv } from "#src/common/app-env.ts";
import { lookUpRoom } from "#src/modules/chat/rooms.client.ts";

/**
 * The first request to a Durable Object creates it, so a room nobody has opened gets its empty
 * history from here. https://developers.cloudflare.com/durable-objects/api/namespace/
 */
export const knownRoomGuard = defineMiddleware<AppEnv, "/:room">(async (c, next) => {
  if ((await lookUpRoom(c, c.req.param("room"))) === "missing") return c.json([]);
  await next();
});
