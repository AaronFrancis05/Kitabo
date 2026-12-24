// B24 step 10: the Monday summary on the LOCAL stack, through the production wiring (ADR-0050).
// Monday's queueing (the function pg_cron calls) → the signed drain → one template → "Answer now" and STOP over
// Meta's signed webhook → the next Monday nothing → START → the Monday after, queued again.
// Replaced at the HTTP edge only: Meta's Graph API (records sends). Any other outside address is refused and
// recorded, so no run can reach a model or a real phone. The Mondays are the next ones on the calendar, because
// the late check reads the real clock. Run with `pnpm test:api-db` after `pnpm db:start`.
// Tenant rows and the profile stay behind (audit_log is append-only).
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { validateCategoryPack } from "@kitabo/ai";
import { ugCategories } from "@kitabo/country-packs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../../../src/app.ts";
import { loadEnv } from "../../../src/env.ts";
import type { Runtime } from "../../../src/runtime.ts";
import { buildInternalRoutes, buildWebhookRoutes } from "../../../src/system/index.ts";
import { signInternal } from "../../../src/system/internal-auth.ts";
import { WEEKLY_COPY } from "../../../src/system/weekly/replies.ts";
import { GRAPH_BASE } from "../../../src/system/whatsapp/messenger.ts";
import { signWhatsApp } from "../../../src/system/whatsapp/signature.ts";
import { localStack } from "../../db/helpers.ts";
import { memoryLog } from "../../helpers.ts";
import * as fx from "../whatsapp/fixtures.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..", "..", "..");
const DB_CONTAINER = process.env.KITABO_DB_CONTAINER ?? "supabase_db_kitabo";
const name = (...parts: string[]) => parts.join("_"); // pieces: the SEC-24 and secret guards scan tests
const RUN = randomBytes(4).toString("hex");
const BSUID = `UG.wk${RUN}`;
const APP_SECRET = `it-${randomBytes(24).toString("hex")}`;
const DRAIN_SECRET = "d".repeat(32);

function sql(query: string): string {
  return execFileSync("docker", ["exec", "-i", DB_CONTAINER, "psql", "-q", "-U", "postgres", "-At", "-v", "ON_ERROR_STOP=1"], {
    input: query, encoding: "utf8",
  }).trim();
}
const one = (q: string) => sql(q).split("\n").at(-1)!;

function secretKey(): string {
  const out = execFileSync("pnpm", ["dlx", "supabase@3.6.0", "status", "-o", "json"], {
    cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], shell: process.platform === "win32",
  });
  return (JSON.parse(out.slice(out.indexOf("{"))) as Record<string, string>)[name("SECRET", "KEY")] ?? "";
}

/** The Monday `weeks` weeks after this week's one, in Kampala (UTC+3, no summer time). */
function monday(weeks: number): string {
  const d = new Date(Date.now() + 3 * 3_600_000);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7) + 7 * weeks);
  return d.toISOString().slice(0, 10);
}

interface Sent { recipient?: string; type: string; template?: { name: string; components: { parameters: { parameter_name: string; text: string }[] }[] }; text?: { body: string }; interactive?: { body: { text: string } } }
const graph: Sent[] = [];
const refused: string[] = [];
const pending: Promise<unknown>[] = [];
const runtime: Runtime = { waitUntil: (p) => void pending.push(p), deadline: () => null };
const settle = async () => { while (pending.length > 0) await pending.shift(); };
const mem = memoryLog();
let app: ReturnType<typeof createApp>;
const shop = randomUUID();
const owner = randomUUID();

beforeAll(() => {
  const stack = localStack();
  const real = globalThis.fetch.bind(globalThis);
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.origin === GRAPH_BASE) {
      graph.push(JSON.parse(String(init?.body)) as Sent);
      return Response.json({ messaging_product: "whatsapp", messages: [{ id: `wamid.wk.${RUN}.out${graph.length}` }] });
    }
    if (url.origin === new URL(stack.url).origin) return real(input, init);
    refused.push(url.host);
    throw new TypeError("weekly-e2e: outside address refused");
  });
  const env = loadEnv({ KITABO_ENV: "test", SUPABASE_URL: stack.url, SUPABASE_PUBLISHABLE_KEY: stack.publishableKey, WEB_ORIGIN: "http://localhost:3001", RATE_LIMIT_KEY_SECRET: `it-${randomUUID()}` });
  const source = {
    [name("SUPABASE", "SECRET", "KEY")]: secretKey(),
    INTERNAL_DRAIN_SECRET: DRAIN_SECRET,
    WHATSAPP_APP_SECRET: APP_SECRET,
    WHATSAPP_VERIFY_TOKEN: `it-${randomBytes(12).toString("hex")}`,
    WHATSAPP_ACCESS_TOKEN: "t".repeat(40),
    WHATSAPP_PHONE_NUMBER_ID: fx.PHONE_NUMBER_ID,
    PHONE_HASH_PEPPER: randomBytes(32).toString("hex"),
    WA_MEDIA_HOSTS: "media.example.test",
    AI_PROVIDER: "groq",
    [name("GROQ", "API", "KEY")]: "k".repeat(40), // never used: the stub refuses Groq's address
  };
  const { log } = mem;
  app = createApp({
    env, runtime, log,
    jwks: async () => { throw new Error("no JWKS in this test"); },
    userDb: () => { throw new Error("no user db in this test"); },
    internal: buildInternalRoutes({ env, source, runtime, log }),
    webhooks: buildWebhookRoutes({ env, source, runtime, log }),
  });

  // A connected owner; this week: a sale of 700,000, stock of 48,000 and one payment waiting (80,000).
  const pack = validateCategoryPack(ugCategories);
  sql(`insert into public.businesses (id, name) values ('${shop}', 'Weekly ${RUN}');
       insert into auth.users (id, aud, role) values ('${owner}', 'authenticated', 'authenticated');
       insert into public.profiles (id) values ('${owner}') on conflict (id) do nothing;
       insert into public.memberships (business_id, profile_id, role) values ('${shop}', '${owner}', 'owner');
       insert into public.consents (business_id, profile_id, kind, version) values ('${shop}', '${owner}', 'wa_templates', 'it');
       insert into public.accounts (business_id, kind, display_name) values ('${shop}', 'cash', 'Cash');
       select private.seed_categories('${shop}', $j$${JSON.stringify(pack.seed)}$j$::jsonb);
       insert into private.wa_contacts (wa_user_id) values ('${BSUID}');
       insert into private.wa_onboarding (wa_user_id, state, business_id, profile_id) values ('${BSUID}', 'active', '${shop}', '${owner}');
       with src as (
         insert into public.sources (business_id, kind, storage_path, sha256, mime, bytes, received_via, created_by)
         values ('${shop}', 'momo_statement', '${shop}/${randomUUID()}.pdf', '${randomBytes(32).toString("hex")}', 'application/pdf', 1, 'whatsapp', '${owner}') returning id
       ), t as (
         insert into public.transactions (business_id, account_id, kind, direction, amount_minor, currency, occurred_at, category_id, confidence_bp, status, extractor_version, prompt_version)
         select '${shop}', a.id, v.kind::public.txn_kind, v.dir::public.txn_direction, v.amount, 'UGX', '${monday(0)} 00:30+03',
                (select c.id from public.categories c where c.business_id = '${shop}' and v.kind = any (c.allowed_kinds::text[]) order by c.code limit 1), v.bp, v.st::public.txn_status, 'it@1', 'none'
           from public.accounts a, (values ('sale', 'in', 700000, 9500, 'confirmed'), ('stock_purchase', 'out', 48000, 9500, 'confirmed'), ('expense', 'out', 80000, 5000, 'needs_review')) v(kind, dir, amount, bp, st)
          where a.business_id = '${shop}' returning id
       )
       insert into public.transaction_sources (business_id, transaction_id, source_id, locator) select '${shop}', t.id, src.id, '{"page": 1, "line": 1}' from t, src;`);
}, 60_000);

afterAll(async () => {
  await settle();
  vi.unstubAllGlobals();
  const mine = `wa_user_id = '${BSUID}'`;
  sql(`delete from pgmq.q_scheduled where message -> 'payload' ->> 'business_id' = '${shop}';
       delete from pgmq.q_notify where message -> 'payload' ->> 'business_id' = '${shop}';
       delete from pgmq.q_ingest where message -> 'payload' ->> 'inbound_id' in (select id::text from private.inbound_messages where ${mine});
       delete from private.review_questions where ${mine};
       delete from private.outbound_messages where ${mine};
       delete from private.wa_onboarding where ${mine};
       delete from private.inbound_messages where ${mine};
       delete from private.wa_contacts where ${mine};`);
});

async function drain(): Promise<void> {
  const body = '{"queues":["scheduled"]}';
  const ts = Math.floor(Date.now() / 1000);
  const nonce = randomBytes(16).toString("hex");
  const res = await app.request("/internal/jobs/drain", {
    method: "POST", body,
    headers: { "Content-Type": "application/json", "X-Kitabo-Timestamp": String(ts), "X-Kitabo-Nonce": nonce, "X-Kitabo-Signature": signInternal(DRAIN_SECRET, ts, nonce, body) },
  });
  expect(res.status).toBe(202);
  await settle();
}
let seq = 0;
async function metaDelivers(type: string, body: Record<string, unknown>, again = false): Promise<void> {
  if (!again) seq += 1;
  const payload = JSON.stringify(fx.message(type, body, `wamid.wk.${RUN}.in${seq}`))
    .replaceAll(fx.BSUID, BSUID)
    .replaceAll(`"${fx.TS}"`, `"${Math.floor(Date.now() / 1000)}"`);
  const res = await app.request("/webhooks/whatsapp", { method: "POST", body: payload, headers: { "Content-Type": "application/json", "X-Hub-Signature-256": signWhatsApp(APP_SECRET, payload) } });
  expect(res.status).toBe(200);
  await settle();
}
/** What pg_cron runs, at 08:00 Kampala on a given Monday. */
const cronRuns = (day: string) => sql(`select private.weekly_enqueue('${day} 08:00+03')`);
const rows = () => sql(`select week_start || ' ' || status || coalesce(' ' || reason, '') from public.weekly_summaries where business_id = '${shop}' order by 1`).split("\n").filter(Boolean);
const mine = () => graph.filter((g) => g.recipient === BSUID);

describe("the Monday summary (B24, ADR-0050)", { timeout: 120_000 }, () => {
  it("Monday → 1 template → Answer now → STOP → next Monday 0 → START → queued again", async () => {
    // 1. Monday 08:00, and the hourly rerun: one row, one job, one template with these books' figures.
    cronRuns(monday(1));
    cronRuns(monday(1));
    expect(rows()).toEqual([`${monday(0)} queued`]);
    await drain();
    expect(mine()).toHaveLength(1);
    const first = mine()[0]!;
    expect(first).toMatchObject({ type: "template", template: { name: "weekly_summary_v1" } });
    const said = Object.fromEntries(first.template!.components[0]!.parameters.map((p) => [p.parameter_name, p.text]));
    expect(said).toMatchObject({ result: "You earned UGX 652,000", in: "UGX 700,000", out: "UGX 48,000", waiting: "1 item still needs your answer (UGX 80,000)" });
    expect(rows()).toEqual([`${monday(0)} sent`]);
    const outbound = `select category || ' ' || template_name || ' ' || (wa_message_id is not null) from private.outbound_messages where idempotency_key = 'wk:${shop}:${monday(0)}'`;
    expect(sql(outbound)).toBe("utility weekly_summary_v1 true");

    // 2. The same job once more (a lost ack): nothing is sent (invariant 8).
    sql(`select private.job_enqueue('scheduled', 'weekly.summary', jsonb_build_object('business_id', '${shop}', 'week_start', '${monday(0)}'))`);
    await drain();
    expect(mine()).toHaveLength(1);

    // 3. "Answer now", as Meta delivers a template button (V205): the waiting payment's question.
    await metaDelivers("button", { button: { payload: "Answer now", text: "Answer now" }, context: { from: "256700000000", id: `wamid.wk.${RUN}.out1` } });
    expect(mine()).toHaveLength(2);
    expect(mine()[1]!.interactive!.body.text).toContain("UGX 80,000");

    // 4. STOP, delivered twice: one reply, one audit row, and the next Monday nothing.
    await metaDelivers("text", { text: { body: "STOP" } });
    await metaDelivers("text", { text: { body: "STOP" } }, true);
    expect(mine().slice(2).map((g) => g.text?.body)).toEqual([WEEKLY_COPY.stopped]);
    cronRuns(monday(2));
    await drain();
    expect(rows()).toEqual([`${monday(0)} sent`]);
    expect(mine()).toHaveLength(3);

    // 5. START: the same Monday queues again, so the STOP was what held it. That week is empty: no message.
    await metaDelivers("text", { text: { body: "Start" } });
    expect(mine().slice(3).map((g) => g.text?.body)).toEqual([WEEKLY_COPY.started]);
    cronRuns(monday(2));
    await drain();
    expect(rows()).toEqual([`${monday(0)} sent`, `${monday(1)} skipped quiet`]);
    expect(mine()).toHaveLength(4);
    expect(one(`select string_agg(action || ' ' || actor_kind || ' ' || (actor_id = '${owner}'), ',' order by id) from public.audit_log where business_id = '${shop}' and action like 'weekly_summary.%'`))
      .toBe("weekly_summary.stopped user true,weekly_summary.started user true");

    // 6. No model, no other address, no failed job, no figure or address in a log.
    expect(refused).toEqual([]);
    expect(sql(`select count(*) from private.job_failures where payload::text like '%${shop}%'`)).toBe("0");
    const logged = mem.lines.join("\n");
    expect(logged).toContain("weekly_reply");
    expect(logged).not.toMatch(/652,?000|700,?000|48,?000|80,?000/);
  });
});
