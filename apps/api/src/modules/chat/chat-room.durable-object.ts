import {
  AIChatAgent,
  type ChatResponseResult,
  type OnChatMessageOptions
} from "@cloudflare/ai-chat";
import { getCurrentAgent, type Connection, type ConnectionContext } from "agents";
import type { TaskHandlers, TaskStep } from "agents/tasks";
import {
  createUIMessageStream,
  createUIMessageStreamResponse,
  streamText,
  type TextStreamPart,
  type LanguageModel,
  type InferUIMessageChunk,
  type LanguageModelUsage,
  type UIMessageStreamWriter
} from "ai";
import { z } from "zod";

import {
  ERROR_NOTICE,
  LIMIT_NOTICE,
  type Activity,
  type ChatHistoryEntry,
  type JarvisMessage,
  type Notice
} from "@murugappan/contracts/chat.ts";
import { lenient } from "@murugappan/utils/json.ts";
import { nonEmpty } from "@murugappan/utils/text.ts";
import { messageText } from "@murugappan/utils/ui-message.ts";
import { LLMS_TXT } from "#src/common/content.ts";
import { configured } from "#src/common/env.client.ts";
import { admitFrame } from "#src/modules/chat/chat-frames.ts";
import { deepseek, isInsufficientBalance, jarvisCall } from "#src/modules/chat/deepseek.client.ts";
import { fetchSitePage } from "#src/modules/chat/fetch-page.client.ts";
import { buildMessages, jarvisTools, type Lead } from "#src/modules/chat/prompt.ts";
import {
  CONVERSATION_RETENTION_MS,
  parseVisitorContext,
  type VisitorContext
} from "#src/modules/chat/visitor.ts";
import { contactMailer, sendOpportunityEmail } from "#src/modules/mail/mail.client.ts";
import { globalLimiter } from "#src/modules/rate-limit/rate-limiter.client.ts";
import { parseVisitor, UNKNOWN_VISITOR, VisitorKey } from "#src/modules/rate-limit/visitor-key.ts";

const UNREADABLE = "Sorry, I couldn't read that message.";

// Rounded up to a whole second: the scheduler rounds down, which would fire the expiry early.
function expiryTime(lastSeen: number): number {
  return Math.ceil((lastSeen + CONVERSATION_RETENTION_MS) / 1000) * 1000;
}

const EXPIRY_CALLBACK = "expireConversation" satisfies keyof ChatRoom;

const UNTIL_EXPIRY = { limit: Number.MAX_SAFE_INTEGER, delay: "5 minutes" } as const;

const RequestBody = z.object({ page: lenient(z.string()) });
const Timestamp = z.number();
const ConnectionVisitor = z.object({ visitor: VisitorKey });
const StoredLead = z.object({
  name: z.string().nullable().transform(nonEmpty),
  contact: z.string(),
  summary: z.string()
});
const StoredVisitor = z.object({
  visitor_country: z.string().nullable().default(null),
  visitor_ip: z.string().nullable().default(null),
  visitor_key: z.string().nullable().default(null),
  visitor_first_seen: Timestamp,
  visitor_last_seen: Timestamp
});

const mirrorFailed = (cause: unknown) => console.error("d1 mirror failed", cause);

function logUsage(usage: LanguageModelUsage): void {
  console.log(
    "deepseek usage",
    JSON.stringify({ promptTokens: usage.inputTokens, completionTokens: usage.outputTokens })
  );
}

function noticeResponse(notice: Notice): Response {
  return createUIMessageStreamResponse({
    stream: createUIMessageStream<JarvisMessage>({
      execute: ({ writer }) => writer.write({ type: "data-notice", data: notice })
    })
  });
}

type TurnCall = {
  writer: UIMessageStreamWriter<JarvisMessage>;
  key: string;
  page?: string;
  abortSignal?: AbortSignal;
};

type ClientSafeChunk = Extract<
  InferUIMessageChunk<JarvisMessage>,
  { type: "text-start" | "text-delta" | "text-end" | "data-activity" }
>;

function clientSafeChunk(
  part: TextStreamPart<ReturnType<typeof jarvisTools>>
): ClientSafeChunk | null {
  if (part.type === "text-start") return { type: "text-start", id: part.id };
  if (part.type === "text-delta") return { type: "text-delta", id: part.id, delta: part.text };
  if (part.type === "text-end") return { type: "text-end", id: part.id };
  if (part.type !== "tool-call" || part.dynamic) return null;
  return {
    type: "data-activity",
    data:
      part.toolName === "fetch_page"
        ? fetchActivity(part.input.url)
        : { name: "capture_opportunity" }
  };
}

export class ChatRoom extends AIChatAgent<Env> {
  public maxPersistedMessages = 200;
  public messageConcurrency = "drop" as const;
  public override readonly taskDefinitions = {
    "email-lead": async (_input: null, step: TaskStep) => {
      await step.do("send", { retries: UNTIL_EXPIRY }, () => this.emailLatestLead());
    }
  } satisfies TaskHandlers;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // The handler is an instance property, so wrapping it here sees every frame first.
    const handle = this.onMessage.bind(this);
    this.onMessage = (connection, message) => {
      const admission = admitFrame({ message, stored: this.messages });
      if (admission.kind === "reject") this.rejectRequest(connection, admission.id);
      return admission.kind === "forward" ? handle(connection, admission.frame) : undefined;
    };
  }

  private rejectRequest(connection: Connection, id: string): void {
    connection.send(
      JSON.stringify({
        type: "cf_agent_use_chat_response",
        id,
        body: UNREADABLE,
        done: true,
        error: true
      })
    );
  }

  public async onStart(): Promise<void> {
    this.ctx.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS leads (
         id INTEGER PRIMARY KEY AUTOINCREMENT,
         name TEXT,
         contact TEXT NOT NULL,
         summary TEXT NOT NULL,
         created_at INTEGER NOT NULL
       );
       -- Rooms made before the per-visitor bucket still hold this table, and nothing else drops it.
       DROP TABLE IF EXISTS user_messages;`
    );
    const lastSeen = this.lastSeen();
    if (lastSeen === undefined) return;
    if (expiryTime(lastSeen) > Date.now()) {
      await this.scheduleExpiry({ idempotent: true });
      return;
    }
    if (await this.hasPendingExpiry()) return;
    await this.deleteConversation(lastSeen);
    // destroy() aborts the room only on the next tick, so the request that woke it mustn't go on
    // to read the wiped storage.
    throw new Error("conversation expired");
  }

  public async onConnect(connection: Connection, ctx: ConnectionContext): Promise<void> {
    const visitor = parseVisitorContext(ctx.request.headers);
    const key = parseVisitor(visitor?.ip);
    connection.setState({ visitor: key ?? UNKNOWN_VISITOR });
    if (!visitor) return;
    this.recordVisitor({ visitor, key });
    await this.scheduleExpiry({ idempotent: true });
  }

  public async expireConversation(): Promise<void> {
    const lastSeen = this.lastSeen();
    if (lastSeen === undefined) return;
    if (expiryTime(lastSeen) > Date.now()) {
      await this.scheduleExpiry({ idempotent: false });
      return;
    }
    await this.deleteConversation(lastSeen);
  }

  private async deleteConversation(lastSeen: number): Promise<void> {
    const db = this.env.CHAT_DB;
    const deleted = await db?.batch([
      db
        .prepare(
          `DELETE FROM messages WHERE room_id = ?1
           AND NOT EXISTS (SELECT 1 FROM rooms WHERE room_id = ?1 AND last_seen > ?2)
           RETURNING role, content, created_at`
        )
        .bind(this.name, lastSeen),
      db
        .prepare(`DELETE FROM rooms WHERE room_id = ?1 AND last_seen <= ?2`)
        .bind(this.name, lastSeen)
    ]);
    if (this.lastSeen() !== lastSeen) {
      if (deleted?.some(result => result.meta.changes > 0)) this.restoreMirror(deleted[0].results);
      await this.scheduleExpiry({ idempotent: false });
      return;
    }
    await this.destroy();
  }

  private restoreMirror(deletedMessages: unknown[]): void {
    this.mirrorToD1(db => this.roomRow(db));
    this.mirrorToD1(db =>
      db
        .prepare(
          `INSERT INTO messages (room_id, role, content, created_at)
           SELECT ?1, value ->> 'role', value ->> 'content', value ->> 'created_at'
           FROM json_each(?2)`
        )
        .bind(this.name, JSON.stringify(deletedMessages))
    );
  }

  // Idempotent except from inside expireConversation: its own job still counts as pending until
  // it returns, so an idempotent schedule there would match that job and be dropped with it.
  private async scheduleExpiry({ idempotent }: { idempotent: boolean }): Promise<void> {
    const lastSeen = this.lastSeen();
    if (lastSeen === undefined) return;
    await this.schedule(new Date(expiryTime(lastSeen)), EXPIRY_CALLBACK, undefined, {
      idempotent
    });
  }

  private async hasPendingExpiry(): Promise<boolean> {
    const jobs = await this.listSchedules();
    return jobs.some(job => job.callback === EXPIRY_CALLBACK);
  }

  private lastSeen(): number | undefined {
    return Timestamp.safeParse(this.ctx.storage.kv.get("visitor_last_seen")).data;
  }

  // An interrupted turn is dropped rather than retried, since a retry bills the model again.
  public async onChatRecovery(): Promise<{ continue: false }> {
    return { continue: false };
  }

  public async onChatMessage(
    _onFinish: Parameters<AIChatAgent<Env>["onChatMessage"]>[0],
    options?: OnChatMessageOptions
  ): Promise<Response> {
    try {
      const key = configured(this.env, "DEEPSEEK_API_KEY");
      if (!key) return noticeResponse(LIMIT_NOTICE);
      const admission = await globalLimiter().admitChatTurn({
        visitor: this.turnVisitor(),
        apiKey: key
      });
      if (!admission.allowed) {
        console.log({ event: "chat turn refused", reason: admission.reason });
        return noticeResponse(LIMIT_NOTICE);
      }
      this.mirrorLatestUserMessage();

      const { page } = RequestBody.parse(options?.body ?? {});
      return createUIMessageStreamResponse({
        stream: createUIMessageStream<JarvisMessage>({
          execute: ({ writer }) =>
            this.reply({ writer, key, page, abortSignal: options?.abortSignal })
        })
      });
    } catch (cause) {
      console.error("chat turn failed", cause);
      return noticeResponse(ERROR_NOTICE);
    }
  }

  protected onChatResponse({ message }: ChatResponseResult): void {
    const content = messageText(message);
    if (content) this.mirrorMessage("assistant", content);
  }

  private async reply({ writer, ...call }: TurnCall): Promise<void> {
    writer.write({ type: "start" });
    let wroteText = false;
    let failure: Notice | null = null;
    try {
      wroteText = await this.relayModel({ writer, ...call });
    } catch (cause) {
      failure = await this.failureNotice(cause);
    }
    const notice = failure ?? (wroteText ? null : ERROR_NOTICE);
    if (notice) writer.write({ type: "data-notice", data: notice });
    writer.write({ type: "finish" });
  }

  private async relayModel({ writer, key, page, abortSignal }: TurnCall): Promise<boolean> {
    const result = streamText({
      ...jarvisCall({
        model: this.languageModel(key),
        messages: buildMessages(LLMS_TXT, this.history(), page),
        tools: jarvisTools({
          fetchPage: url => fetchSitePage(this.env.ASSETS, url),
          captureLead: lead => this.captureLead(lead)
        })
      }),
      abortSignal
    });
    let wroteText = false;
    for await (const part of result.stream) {
      if (part.type === "error") throw part.error;
      if (part.type === "finish-step") logUsage(part.usage);
      const chunk = clientSafeChunk(part);
      if (!chunk) continue;
      wroteText ||= chunk.type === "text-delta" && chunk.delta.trim() !== "";
      writer.write(chunk);
    }
    return wroteText;
  }

  private async failureNotice(cause: unknown): Promise<Notice> {
    console.error("chat generation failed", cause);
    if (!isInsufficientBalance(cause)) return ERROR_NOTICE;
    await globalLimiter().markChatExhausted();
    return LIMIT_NOTICE;
  }

  protected languageModel(key: string): LanguageModel {
    return deepseek({ apiKey: key });
  }

  private async captureLead(lead: Lead): Promise<void> {
    this.storeLead(lead);
    await this.tasks.run("email-lead", null, { idempotencyKey: "email-lead" });
  }

  private async emailLatestLead(): Promise<void> {
    try {
      const mailer = contactMailer(this.env);
      if (!mailer) throw new Error("no EMAIL binding or inbox");
      await sendOpportunityEmail({
        ...mailer,
        lead: this.latestLead(),
        transcript: this.history()
      });
    } catch (cause) {
      console.error({ event: "opportunity email failed", err: cause });
      throw cause;
    }
  }

  private turnVisitor(): VisitorKey {
    const state = getCurrentAgent().connection?.state;
    return ConnectionVisitor.safeParse(state).data?.visitor ?? UNKNOWN_VISITOR;
  }

  private recordVisitor({
    visitor,
    key
  }: {
    visitor: VisitorContext;
    key: VisitorKey | null;
  }): void {
    const kv = this.ctx.storage.kv;
    const now = Date.now();
    if (visitor.country !== null) kv.put("visitor_country", visitor.country);
    if (visitor.ip !== null) kv.put("visitor_ip", visitor.ip);
    if (key !== null) kv.put("visitor_key", key);
    kv.put("visitor_last_seen", now);
    if (!Timestamp.safeParse(kv.get("visitor_first_seen")).success) {
      kv.put("visitor_first_seen", now);
    }

    this.mirrorToD1(db => this.roomRow(db));
  }

  private roomRow(db: D1Database): D1PreparedStatement | null {
    const stored = StoredVisitor.safeParse(
      Object.fromEntries(this.ctx.storage.kv.list({ prefix: "visitor_" }))
    );
    if (!stored.success) {
      mirrorFailed(stored.error);
      return null;
    }
    const visitor = stored.data;
    return db
      .prepare(
        `INSERT INTO rooms (room_id, country, ip, visitor_key, first_seen, last_seen)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (room_id) DO UPDATE SET
           country = COALESCE(excluded.country, rooms.country),
           ip = COALESCE(excluded.ip, rooms.ip),
           visitor_key = COALESCE(excluded.visitor_key, rooms.visitor_key),
           last_seen = excluded.last_seen`
      )
      .bind(
        this.name,
        visitor.visitor_country,
        visitor.visitor_ip,
        visitor.visitor_key,
        visitor.visitor_first_seen,
        visitor.visitor_last_seen
      );
  }

  private storeLead(lead: Lead): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO leads (name, contact, summary, created_at) VALUES (?, ?, ?, ?)`,
      lead.name ?? null,
      lead.contact,
      lead.summary,
      Date.now()
    );
  }

  private latestLead(): Lead {
    const [row] = this.ctx.storage.sql
      .exec(`SELECT name, contact, summary FROM leads ORDER BY id DESC LIMIT 1`)
      .toArray();
    return StoredLead.parse(row);
  }

  private history(): ChatHistoryEntry[] {
    return this.messages.flatMap(message => {
      const content = messageText(message);
      return content && (message.role === "user" || message.role === "assistant")
        ? [{ role: message.role, content }]
        : [];
    });
  }

  private mirrorLatestUserMessage(): void {
    const latest = this.messages.findLast(m => m.role === "user");
    if (latest) this.mirrorMessage("user", messageText(latest));
  }

  private mirrorMessage(role: "user" | "assistant", content: string): void {
    this.mirrorToD1(db =>
      db
        .prepare(`INSERT INTO messages (room_id, role, content, created_at) VALUES (?, ?, ?, ?)`)
        .bind(this.name, role, content, Date.now())
    );
  }

  private mirrorToD1(toStatement: (db: D1Database) => D1PreparedStatement | null): void {
    const db = this.env.CHAT_DB;
    const statement = db && toStatement(db);
    if (!statement) return;
    this.ctx.waitUntil(statement.run().catch(mirrorFailed));
  }
}

export function fetchActivity(url: string): Activity {
  try {
    return { name: "fetch_page", detail: new URL(url).pathname };
  } catch {
    return { name: "fetch_page" };
  }
}
