import type { Me, MemberRole, RateLimitResult, TransactionRow, UserDb, UserDbFactory } from "../src/db.ts";

/** An in-memory UserDb: roles by business, fixed-window counters, optional failures. */
export function fakeDb(opts: { roles?: Record<string, MemberRole>; me?: Me; failRateLimit?: boolean; txns?: TransactionRow[] } = {}) {
  const counts = new Map<string, number>();
  const keys: string[] = [];
  const db: UserDb = {
    async myRole(businessId) {
      return opts.roles?.[businessId] ?? null;
    },
    async me() {
      return opts.me ?? { shops: [], phoneMasked: null };
    },
    async rateLimitHit(keyHash, limit, windowS): Promise<RateLimitResult> {
      if (opts.failRateLimit) throw new Error("connection refused");
      keys.push(keyHash);
      const n = (counts.get(keyHash) ?? 0) + 1;
      counts.set(keyHash, n);
      return n <= limit ? { allowed: true, retryAfterS: 0 } : { allowed: false, retryAfterS: windowS };
    },
    async transaction(businessId, id) {
      return opts.txns?.find((t) => t.business_id === businessId && t.id === id) ?? null;
    },
  };
  const factory: UserDbFactory = () => db;
  return { db, factory, keys, nextWindow: () => counts.clear() };
}
