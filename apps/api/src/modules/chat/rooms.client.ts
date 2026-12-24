import type { Context } from "hono";

import type { AppEnv } from "#src/common/app-env.ts";
import { CONVERSATION_RETENTION_MS } from "#src/modules/chat/visitor.ts";

export async function deleteExpiredConversations(env: Env, now: number): Promise<void> {
  const cutoff = now - CONVERSATION_RETENTION_MS;
  const db = env.CHAT_DB;
  const [, rooms] = await db.batch([
    db
      .prepare(
        `DELETE FROM messages WHERE room_id IN (SELECT room_id FROM rooms WHERE last_seen <= ?)`
      )
      .bind(cutoff),
    db.prepare(`DELETE FROM rooms WHERE last_seen <= ?`).bind(cutoff)
  ]);
  console.log({ event: "expired conversations deleted", rooms: rooms?.meta.changes });
}

export async function lookUpRoom(
  c: Context<AppEnv>,
  room: string
): Promise<"exists" | "missing" | "unknown"> {
  try {
    const row = await c.env.CHAT_DB.prepare(`SELECT 1 FROM rooms WHERE room_id = ?`)
      .bind(room)
      .first();
    return row === null ? "missing" : "exists";
  } catch (cause) {
    console.error({ event: "room lookup failed", err: cause });
    return "unknown";
  }
}
