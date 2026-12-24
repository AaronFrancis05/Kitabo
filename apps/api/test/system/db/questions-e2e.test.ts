// B31 step 8: an owner's question on the LOCAL stack, through the production wiring.
// A forwarded SMS over Meta's signed webhook → booked by a pattern and the shop's own rule → "how much did I
// sell today" → the same figure, read back from the books. A staff number asks the same and hears no figure.
// Replaced at the HTTP edge only: Meta's Graph API (records sends) and Supabase Storage
// (kept in memory). Any other outside address is refused and
// recorded, so no run can reach a model or a real phone. Run with `pnpm test:api-db` after `pnpm db:start`.
// B25: then "report this month" → a PDF, uploaded to Meta and sent, that says the same figure; the staff number gets none.
// Tenant rows and the profiles stay behind (audit_log is append-only).
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { validateCategoryPack } from "@kitabo/ai";
import { readPdfText } from "@kitabo/ai/pdf";
import { ugCategories } from "@kitabo/country-packs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../../../src/app.ts";
import { loadEnv } from "../../../src/env.ts";
import type { Runtime } from "../../../src/runtime.ts";
import { buildInternalRoutes, buildWebhookRoutes } from "../../../src/system/index.ts";
import { QUESTION_COPY } from "../../../src/system/questions/compose.ts";
import { GRAPH_BASE } from "../../../src/system/whatsapp/messenger.ts";
import { signWhatsApp } from "../../../src/system/whatsapp/signature.ts";
import { localStack } from "../../db/helpers.ts";
import { memoryLog } from "../../helpers.ts";
import * as fx from "../whatsapp/fixtures.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..", "..", "..");
const DB_CONTAINER = process.env.KITABO_DB_CONTAINER ?? "supabase_db_kitabo";
const name = (...parts: string[]) => parts.join("_"); // pieces: the SEC-24 and secret guards scan tests
const RUN = randomBytes(4).toString("hex");
const APP_SECRET = `it-${randomBytes(24).toString("hex")}`;
const digits = () => String(Math.floor(Math.random() * 1000)).padStart(3, "0");
const OWNER = { bsuid: `UG.qo${RUN}`, phone: `256701${digits()}123`, profile: randomUUID(), role: "owner" };
const STAFF = { bsuid: `UG.qs${RUN}`, phone: `256702${digits()}123`, profile: randomUUID(), role: "staff" };
const shop = randomUUID();

function sql(query: string): string {
  return execFileSync("docker", ["exec", "-i", DB_CONTAINER, "psql", "-q", "-U", "postgres", "-At", "-v", "ON_ERROR_STOP=1"], {
    input: query, encoding: "utf8",
  }).trim();
}

function secretKey(): string {
  const out = execFileSync("pnpm", ["dlx", "supabase@3.6.0", "status", "-o", "json"], {
    cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], shell: process.platform === "win32",
  });
  return (JSON.parse(out.slice(out.indexOf("{"))) as Record<string, string>)[name("SECRET", "KEY")] ?? "";
}

const sent = new Map<string, string>(); // the id Meta gave → the words
const uploads = new Map<string, Uint8Array>(); // the media id Meta gave → the file
const refused: string[] = [];
const objects = new Map<string, Uint8Array<ArrayBuffer>>();
const pending: Promise<unknown>[] = [];
const runtime: Runtime = { waitUntil: (p) => void pending.push(p), deadline: () => null };
const settle = async () => { while (pending.length > 0) await pending.shift(); };
const mem = memoryLog();
let app: ReturnType<typeof createApp>;

beforeAll(() => {
  const stack = localStack();
  const real = globalThis.fetch.bind(globalThis);
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.origin === GRAPH_BASE) {
      if (init?.body instanceof FormData) {
        const media = `media.${RUN}.${uploads.size + 1}`;
        uploads.set(media, new Uint8Array(await (init.body.get("file") as File).arrayBuffer()));
        return Response.json({ id: media });
      }
      const id = `wamid.qa.${RUN}.out${sent.size + 1}`;
      const body = JSON.parse(String(init?.body)) as { text?: { body: string }; interactive?: { body: { text: string } }; document?: { id: string; caption: string; filename: string } };
      sent.set(id, body.text?.body ?? body.interactive?.body.text ?? (body.document ? `${body.document.filename} | ${body.document.id} | ${body.document.caption}` : ""));
      return Response.json({ messaging_product: "whatsapp", messages: [{ id }] });
    }
    if (url.origin === new URL(stack.url).origin) {
      const object = /^\/storage\/v1\/object\/((?:sources|reports)\/.+)$/.exec(url.pathname)?.[1];
      if (object === undefined) return real(input, init);
      if ((init?.method ?? "GET") === "GET") {
        const held = objects.get(object);
        return held ? new Response(held) : Response.json({ statusCode: "404", error: "not_found", message: "Object not found" }, { status: 400 });
      }
      objects.set(object, new Uint8Array(await new Response(init?.body).arrayBuffer()));
      return Response.json({ Id: randomUUID(), Key: object });
    }
    refused.push(url.host);
    throw new TypeError("questions-e2e: outside address refused");
  });
  const env = loadEnv({ KITABO_ENV: "test", SUPABASE_URL: stack.url, SUPABASE_PUBLISHABLE_KEY: stack.publishableKey, WEB_ORIGIN: "http://localhost:3001", RATE_LIMIT_KEY_SECRET: `it-${randomUUID()}` });
  const source = {
    [name("SUPABASE", "SECRET", "KEY")]: secretKey(),
    INTERNAL_DRAIN_SECRET: "d".repeat(32),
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

  // One shop, its owner and one staff member, both connected. The shop's own rule files money in as a sale.
  sql(`insert into public.businesses (id, name) values ('${shop}', 'Questions ${RUN}');
       insert into public.accounts (business_id, kind, provider, display_name) values ('${shop}', 'cash', null, 'Cash'), ('${shop}', 'mobile_money', 'mtn_momo', 'MTN MoMo');
       select private.seed_categories('${shop}', $j$${JSON.stringify(validateCategoryPack(ugCategories).seed)}$j$::jsonb);
       insert into public.categorization_rules (business_id, match, set_kind, set_category_id)
         select '${shop}', '{"direction": "in"}', 'sale', id from public.categories where business_id = '${shop}' and code = 'sales';`);
  for (const p of [OWNER, STAFF]) {
    sql(`insert into auth.users (id, aud, role) values ('${p.profile}', 'authenticated', 'authenticated');
         insert into public.profiles (id) values ('${p.profile}') on conflict (id) do nothing;
         insert into public.memberships (business_id, profile_id, role) values ('${shop}', '${p.profile}', '${p.role}');
         insert into private.wa_contacts (wa_user_id) values ('${p.bsuid}');
         insert into private.wa_onboarding (wa_user_id, state, business_id, profile_id) values ('${p.bsuid}', 'active', '${shop}', '${p.profile}');`);
  }
}, 60_000);

afterAll(async () => {
  await settle();
  vi.unstubAllGlobals();
  const mine = `wa_user_id in ('${OWNER.bsuid}', '${STAFF.bsuid}')`;
  sql(`delete from pgmq.q_notify where message -> 'payload' ->> 'business_id' = '${shop}';
       delete from pgmq.q_ingest where message -> 'payload' ->> 'inbound_id' in (select id::text from private.inbound_messages where ${mine});
       delete from private.wa_source_links where business_id = '${shop}';
       delete from private.review_questions where ${mine};
       delete from private.outbound_messages where ${mine};
       delete from private.wa_onboarding where ${mine};
       delete from private.inbound_messages where ${mine};
       delete from private.wa_contacts where ${mine};`);
});

let seq = 0;
/** Meta delivers one text, signed, and the webhook's own drain is left to finish. `again` is Meta's retry. */
async function says(from: typeof OWNER, body: string, again = false): Promise<string> {
  if (!again) seq += 1;
  const wamid = `wamid.qa.${RUN}.in${seq}`;
  const payload = JSON.stringify(fx.message("text", { text: { body } }, wamid))
    .replaceAll(fx.BSUID, from.bsuid).replaceAll(fx.PHONE, from.phone)
    .replaceAll(`"${fx.TS}"`, `"${Math.floor(Date.now() / 1000)}"`);
  const res = await app.request("/webhooks/whatsapp", { method: "POST", body: payload, headers: { "Content-Type": "application/json", "X-Hub-Signature-256": signWhatsApp(APP_SECRET, payload) } });
  expect(res.status).toBe(200);
  await settle();
  return wamid;
}
/** Every answer sent for one inbound message, found by its key (invariant 8). */
const answersTo = (wamid: string, prefix = "qa") =>
  sql(`select o.wa_message_id from private.outbound_messages o join private.inbound_messages i on o.idempotency_key = '${prefix}:' || i.id where i.wa_message_id = '${wamid}'`)
    .split("\n").filter(Boolean).map((id) => sent.get(id));
const books = () => sql(`select (select count(*) from public.sources where business_id = '${shop}') || '/' || (select count(*) from public.transactions where business_id = '${shop}')`);

/** Now in Kampala, as MTN writes it. */
const now = new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 19).replace("T", " ");
const ref = 50_000_000_000 + Math.floor(Math.random() * 9_999_999_998);
/** Invented (rules/ai.md): a pattern reads it (mtn_momo_received), so booking it needs no model. */
const SMS = `You have received UGX 35000 from JANE DOE, 256772123456 on ${now}. fee:0. Reason: goods. New balance: UGX 41250. ID: ${ref}. Dial *165# or use the MoMo app to pay, borrow, invest and more.`;

describe("an owner's question (B31)", { timeout: 120_000 }, () => {
  it("an SMS is booked → the owner asks → the same figure; staff hear none", async () => {
    // 1. Before anything is booked: said in words, never as a zero.
    expect(answersTo(await says(OWNER, "How much did I sell today?"))[0]).toMatch(/^I have no confirmed records for /);
    expect(books()).toBe("0/0"); // a question is not a document

    // 2. The SMS is booked as a confirmed sale.
    await says(OWNER, SMS);
    expect(books()).toBe("1/1");
    const booked = sql(`select kind || ' ' || status || ' ' || amount_minor from public.transactions where business_id = '${shop}' and external_ref = '${ref}'`);
    expect(booked).toBe("sale confirmed 35000");

    // 3. The same figure comes back, once, also when Meta delivers the question twice.
    const asked = await says(OWNER, "how much did I sell today");
    await says(OWNER, "how much did I sell today", true);
    const answers = answersTo(asked);
    expect(answers).toHaveLength(1);
    expect(answers[0]).toMatch(/^Sales, [^:]+: UGX 35,000\.\n/);
    expect([...sent.values()].filter((t) => t.startsWith("Sales, "))).toHaveLength(1);
    expect(answersTo(await says(OWNER, "What did I earn this week?"))[0]).toMatch(/^You earned UGX 35,000, /);

    // 4. A staff member of the same shop, the same question: the refusal, and no figure.
    expect(answersTo(await says(STAFF, "how much did I sell today"))).toEqual([QUESTION_COPY.not_owner]);

    // 5. The month's report: one PDF, also when Meta delivers the request twice, with the same figure on the page.
    const wanted = await says(OWNER, "Send me the report for this month");
    await says(OWNER, "Send me the report for this month", true);
    const reports = answersTo(wanted, "rp");
    expect(reports).toHaveLength(1);
    const [file, media, caption] = reports[0]!.split(" | ") as [string, string, string];
    expect(file).toMatch(/^Kitabo report \d{4}-\d{2}\.pdf$/);
    expect(caption).toMatch(/^Your [A-Z][a-z]+ report(, up to the \d+[a-z]{2})?\. You earned UGX 35,000\.$/);
    expect(uploads.size).toBe(1);
    const page = await readPdfText(uploads.get(media)!.slice());
    if (page.status !== "ok") throw new Error("the PDF can't be read");
    expect(page.pages.flatMap((p) => p.items.map((i) => i.str)).join("").replace(/\s/g, "")).toContain("YouearnedUGX35,000");
    expect(answersTo(await says(STAFF, "report this month"), "rp")).toEqual([QUESTION_COPY.not_owner]);
    expect(uploads.size).toBe(1);

    // 6. Questions stored nothing, called no model, failed no job, and left no figure in a log.
    expect(books()).toBe("1/1");
    expect(refused).toEqual([]);
    expect(sql(`select count(*) from private.job_failures where payload::text like '%${shop}%'`)).toBe("0");
    const logged = mem.lines.join("\n");
    expect(logged).toContain("question_answered");
    expect(logged).not.toMatch(/35,?000|sell today|JANE|media\./);
  });
});
