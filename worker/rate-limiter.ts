import { DurableObject } from "cloudflare:workers";

import { fetchDeepseekBalance } from "./ai";
// Limits live in api/contact.ts so the Astro bundle can quote them without
// importing `cloudflare:workers`.
import { CONTACT_DAILY_GLOBAL, CONTACT_DAILY_PER_CLIENT } from "./api/contact";

// Chat is gated on the real DeepSeek balance. The reserve keeps the last
// exchange from running out mid-reply.
export const BALANCE_RESERVE_USD = 0.05;

// DeepSeek's balance lags real usage, so a shorter TTL buys little; the 402
// path is the accurate one.
const BALANCE_TTL_MS = 10 * 60 * 1000;

const BALANCE_KEY = "deepseek:balance";

type CachedBalance = {
  available: boolean;
  totalUsd: number;
  checkedAt: number;
};

/** What is left of each contact tier today, after the reporting call. */
export type ContactUsage = { clientRemaining: number; globalRemaining: number };

export type ContactSlot = ContactUsage &
  ({ allowed: true } | { allowed: false; scope: "client" | "global" });

// One fixed-name instance ("global") shared by every ChatRoom, so the balance
// is checked once and one room's 402 gates the whole site.
export class RateLimiter extends DurableObject {
  private sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as never);
    this.sql = ctx.storage.sql;
    // Obsolete chat counter tables are left in place: the schema is additive.
    // Keyed "<day>:global" / "<day>:client:<ip>" so stale days are easy to purge.
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS contact_counters (
        key TEXT PRIMARY KEY,
        count INTEGER NOT NULL DEFAULT 0
      )`
    );
  }

  // Fails OPEN on a lookup error, since the next 402 catches an empty account.
  async chatAvailable(
    apiKey: string,
    // Injected by tests only; an RPC caller passes just the key.
    fetcher: typeof fetch = fetch
  ): Promise<boolean> {
    const cached = await this.ctx.storage.get<CachedBalance>(BALANCE_KEY);
    if (cached && Date.now() - cached.checkedAt < BALANCE_TTL_MS) {
      return cached.available && cached.totalUsd > BALANCE_RESERVE_USD;
    }
    try {
      const { available, totalUsd } = await fetchDeepseekBalance(apiKey, fetcher);
      await this.ctx.storage.put(BALANCE_KEY, {
        available,
        totalUsd,
        checkedAt: Date.now()
      } satisfies CachedBalance);
      return available && totalUsd > BALANCE_RESERVE_USD;
    } catch (err) {
      console.error("deepseek balance check failed", err);
      return true;
    }
  }

  // Parks the cache as exhausted; it expires normally, so a top-up is picked
  // up at the next TTL boundary.
  async markChatExhausted(): Promise<void> {
    await this.ctx.storage.put(BALANCE_KEY, {
      available: false,
      totalUsd: 0,
      checkedAt: Date.now()
    } satisfies CachedBalance);
  }

  // Synchronous so read-check-increment is atomic in the DO. A client-blocked
  // request never touches the global counter.
  takeContactSlot(client: string): ContactSlot {
    const day = this.today();
    this.sql.exec(`DELETE FROM contact_counters WHERE key NOT LIKE ?`, `${day}:%`);
    const clientKey = `${day}:client:${client}`;
    const globalKey = `${day}:global`;
    const clientUsed = this.contactCount(clientKey);
    if (clientUsed >= CONTACT_DAILY_PER_CLIENT)
      return {
        allowed: false,
        scope: "client",
        ...this.remaining(clientUsed, this.contactCount(globalKey))
      };
    const globalUsed = this.contactCount(globalKey);
    if (globalUsed >= CONTACT_DAILY_GLOBAL)
      return {
        allowed: false,
        scope: "global",
        ...this.remaining(clientUsed, globalUsed)
      };
    this.bumpContact(clientKey);
    this.bumpContact(globalKey);
    return { allowed: true, ...this.remaining(clientUsed + 1, globalUsed + 1) };
  }

  /** Remaining allowance without spending any, for a dry run. */
  contactUsage(client: string): ContactUsage {
    const day = this.today();
    return this.remaining(
      this.contactCount(`${day}:client:${client}`),
      this.contactCount(`${day}:global`)
    );
  }

  private remaining(clientUsed: number, globalUsed: number): ContactUsage {
    return {
      clientRemaining: Math.max(0, CONTACT_DAILY_PER_CLIENT - clientUsed),
      globalRemaining: Math.max(0, CONTACT_DAILY_GLOBAL - globalUsed)
    };
  }

  contactsSentToday(): number {
    return this.contactCount(`${this.today()}:global`);
  }

  private contactCount(key: string): number {
    const rows = this.sql.exec(`SELECT count FROM contact_counters WHERE key = ?`, key).toArray();
    return rows.length ? (rows[0].count as number) : 0;
  }

  private bumpContact(key: string): void {
    this.sql.exec(
      `INSERT INTO contact_counters (key, count) VALUES (?, 1)
       ON CONFLICT (key) DO UPDATE SET count = count + 1`,
      key
    );
  }

  private today(): string {
    return new Date().toISOString().slice(0, 10);
  }
}
