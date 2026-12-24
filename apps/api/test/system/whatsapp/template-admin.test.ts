// B24 step 8 · wa:template against a stubbed Graph. No real call, and the token never shows.
import { ugWhatsAppTemplates } from "@kitabo/country-packs";
import { describe, expect, it } from "vitest";
import { EnvError } from "../../../src/env.ts";
import { waTemplate } from "../../../src/system/index.ts";
import { createRequest, validateTemplates } from "../../../src/system/whatsapp/templates.ts";

const TOKEN = "EAAtoken" + "x".repeat(40);
const SOURCE = { WHATSAPP_ACCESS_TOKEN: TOKEN, WHATSAPP_BUSINESS_ACCOUNT_ID: "102290129340398" };
const URL_BASE = "https://graph.facebook.com/v27.0/102290129340398/message_templates";
const ours = validateTemplates(ugWhatsAppTemplates).get("weekly_summary_v1")!;
/** Meta answers its enums in uppercase (V210). */
const upper = createRequest(ours);
const remote = {
  ...upper, id: "1", status: "APPROVED", category: "UTILITY", parameter_format: "NAMED", rejected_reason: "NONE",
  components: upper.components.map((c) => ({ ...c, type: c.type.toUpperCase(), ...("buttons" in c ? { buttons: c.buttons!.map((b) => ({ ...b, type: "QUICK_REPLY" })) } : {}) })),
};

function stub(...answers: (Response | Error)[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const a = answers[calls.length - 1];
    if (a === undefined) throw new Error("unexpected call");
    if (a instanceof Error) throw a;
    return a;
  }) as unknown as typeof globalThis.fetch;
  return { fetch, calls };
}
const failure = (p: Promise<unknown>) => p.then(() => { throw new Error("did not fail"); }, (e: Error) => e.message);

describe("submit", () => {
  it("POSTs the template with the token in the header only", async () => {
    const { fetch, calls } = stub(Response.json({ id: "1", status: "PENDING", category: "UTILITY" }));
    expect(await waTemplate({ source: SOURCE, action: "submit", fetch })).toEqual({ ok: true, lines: ["weekly_summary_v1 en: sent for review, status PENDING, category UTILITY"] });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(URL_BASE);
    expect(calls[0]!.init).toMatchObject({ method: "POST", headers: { authorization: `Bearer ${TOKEN}` } });
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual(createRequest(ours));
  });
  it("says so when Meta files it as marketing (V203)", async () => {
    const { fetch } = stub(Response.json({ id: "1", status: "PENDING", category: "MARKETING" }));
    expect((await waTemplate({ source: SOURCE, action: "submit", fetch })).lines[0]).toContain("category MARKETING, NOT utility");
  });
  it("a refusal shows the codes, never Graph's text or the token", async () => {
    const { fetch } = stub(Response.json({ error: { code: 100, error_subcode: 2388024, message: `Malformed access token ${TOKEN}` } }, { status: 400 }));
    const msg = await failure(waTemplate({ source: SOURCE, action: "submit", fetch }));
    expect(msg).toBe("Meta refused: HTTP 400, code 100, subcode 2388024 (this name already exists: run check, or raise the version)");
  });
  it("a network failure and an odd answer don't leak either", async () => {
    expect(await failure(waTemplate({ source: SOURCE, action: "submit", fetch: stub(new Error(TOKEN)).fetch }))).toBe("no answer from Meta");
    expect(await failure(waTemplate({ source: SOURCE, action: "submit", fetch: stub(Response.json({ x: TOKEN })).fetch }))).toBe("Meta's answer has an unexpected shape");
  });
});

describe("check", () => {
  it("is ok only when approved and identical, found on a later page", async () => {
    const { fetch, calls } = stub(
      Response.json({ data: [{ ...remote, name: "hello_world" }], paging: { cursors: { after: "CUR" }, next: `https://evil.example/?access_token=${TOKEN}` } }),
      Response.json({ data: [remote], paging: { cursors: { after: "END" } } }),
    );
    expect(await waTemplate({ source: SOURCE, action: "check", fetch })).toEqual({ ok: true, lines: ["weekly_summary_v1 en: status APPROVED, category UTILITY, same as ours"] });
    expect(calls.map((c) => c.url.startsWith(`${URL_BASE}?`))).toEqual([true, true]); // never the `next` URL
    expect(calls.map((c) => new URL(c.url).searchParams.get("after"))).toEqual([null, "CUR"]);
    expect(calls.some((c) => c.url.includes(TOKEN))).toBe(false);
  });
  it.each<[string, object, string]>([
    ["pending", { status: "PENDING" }, "weekly_summary_v1 en: status PENDING, category UTILITY, same as ours"],
    ["rejected", { status: "REJECTED", rejected_reason: "INVALID_FORMAT" }, "weekly_summary_v1 en: status REJECTED, category UTILITY, reason INVALID_FORMAT, same as ours"],
    ["marketing", { category: "MARKETING" }, "weekly_summary_v1 en: status APPROVED, category MARKETING, differs in: category"],
    ["another language only", { language: "en_US" }, "weekly_summary_v1 en: not on Meta, run submit"],
  ])("not ok: %s", async (_n, patch, line) => {
    const { fetch } = stub(Response.json({ data: [{ ...remote, ...patch }] }));
    expect(await waTemplate({ source: SOURCE, action: "check", fetch })).toEqual({ ok: false, lines: [line] });
  });
  it("stops at 20 pages", async () => {
    const page = () => Response.json({ data: [], paging: { cursors: { after: "A" }, next: "x" } });
    const { fetch, calls } = stub(...Array.from({ length: 30 }, page));
    expect(await failure(waTemplate({ source: SOURCE, action: "check", fetch }))).toBe("more than 2000 templates");
    expect(calls).toHaveLength(20);
  });
});

it("missing settings are named, and nothing is called", async () => {
  const { fetch, calls } = stub();
  const err = await waTemplate({ source: { WHATSAPP_ACCESS_TOKEN: TOKEN }, action: "check", fetch }).then(() => null, (e: Error) => e);
  expect(err).toBeInstanceOf(EnvError);
  expect(err!.message).toContain("WHATSAPP_BUSINESS_ACCOUNT_ID");
  expect(err!.message).not.toContain(TOKEN);
  expect(calls).toHaveLength(0);
});
