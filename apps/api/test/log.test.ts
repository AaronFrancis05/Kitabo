import { describe, expect, it } from "vitest";
import { maskPhone, scrub } from "../src/log.ts";
import { memoryLog, testApp } from "./helpers.ts";

// A syntactically valid (unsigned) JWT, built here so no real token is ever in the repo.
const JWT = [
  Buffer.from('{"alg":"ES256","typ":"JWT"}').toString("base64url"),
  Buffer.from('{"sub":"u1","phone":"256772123456"}').toString("base64url"),
  "c2lnbmF0dXJlLXBsYWNlaG9sZGVy",
].join(".");
const PLANTED = ["+256772123456", "0772123456", "256772123456", "+256 772 123 456", "0772-123-456"];
// Low-entropy placeholder: gitleaks flags random-looking literals next to "token".
const SHARE_ID = "share-id-placeholder";
const SHARE_PATH = `/share/${SHARE_ID}`;
const MESSAGE_BODY = "Nasasula 50,000 ku Mukasa";
// Split so the SEC-24 guards stay quiet; the logger must still catch the joined value.
const SECRET_PREFIX = ["sb", "secret", ""].join("_");

describe("maskPhone (invariant 12)", () => {
  it.each(PLANTED)("masks %s to 2567XXXXX456", (p) => {
    expect(maskPhone(`call ${p} now`)).toBe("call 2567XXXXX456 now");
  });

  it("leaves money, ids and longer digit runs alone", () => {
    for (const s of ["9007199254740993", "amount 1500000", "20261214093000"]) expect(maskPhone(s)).toBe(s);
  });
});

describe("logger redaction (SEC-14)", () => {
  it("drops secret keys, masks phones and replaces tokens: snapshot", () => {
    const { log, lines } = memoryLog();
    log.child({ request_id: "r-1" }).info("planted", {
      phones: PLANTED,
      note: `from 0772123456 with Bearer ${JWT}`,
      jwt_in_text: `token was ${JWT}`,
      key_in_text: `key ${SECRET_PREFIX}abcdef123 and sb_publishable_xyz`,
      authorization: `Bearer ${JWT}`,
      headers: { Authorization: `Bearer ${JWT}`, cookie: "sb=1", "x-ok": "fine" },
      body: MESSAGE_BODY,
      text: MESSAGE_BODY,
      share_token: SHARE_ID,
      share_path: SHARE_PATH,
      password: "hunter2",
      amount_minor: 9007199254740993n,
    });
    expect(lines).toHaveLength(1);
    const line = lines[0]!;
    for (const secret of [...PLANTED, JWT, "Bearer ey", "hunter2", MESSAGE_BODY, SHARE_PATH, SHARE_ID, SECRET_PREFIX, "sb_publishable_", "sb=1"]) {
      expect(line).not.toContain(secret);
    }
    expect(line).toContain("2567XXXXX456");
    expect(JSON.parse(line)).toEqual({
      ts: "2026-12-14T09:00:00.000Z",
      level: "info",
      event: "planted",
      request_id: "r-1",
      phones: Array(5).fill("2567XXXXX456"),
      note: "from 2567XXXXX456 with Bearer [redacted]",
      jwt_in_text: "token was [jwt]",
      key_in_text: "key [key] and [key]",
      headers: { "x-ok": "fine" },
      amount_minor: "9007199254740993",
    });
  });

  it("logs an Error as its class only", () => {
    expect(scrub({ err: new TypeError("select * from businesses where phone='0772123456'") })).toEqual({ err: { error_class: "TypeError" } });
  });

  it("access log records the route pattern, never the raw path, and no message text", async () => {
    const mem = memoryLog();
    const app = testApp({ log: mem.log });
    app.get("/share/:token", (c) => c.text("ok"));
    app.post("/messages", () => {
      throw new Error(`could not insert ${MESSAGE_BODY} from 0772123456`);
    });
    await app.request(SHARE_PATH);
    await app.request("/messages", { method: "POST", body: MESSAGE_BODY, headers: { Authorization: `Bearer ${JWT}` } });
    const all = mem.lines.join("\n");
    for (const secret of [SHARE_PATH, SHARE_ID, MESSAGE_BODY, "0772123456", JWT]) expect(all).not.toContain(secret);
    const events = mem.parsed();
    expect(events.find((e) => e.event === "http_request" && e.method === "GET")).toMatchObject({ route: "/share/:token", status: 200 });
    expect(events.find((e) => e.event === "unhandled_error")).toMatchObject({ error_class: "Error" });
    expect(events.find((e) => e.event === "http_request" && e.method === "POST")).toMatchObject({ route: "/messages", status: 500 });
    const reqIds = new Set(events.map((e) => e.request_id));
    expect(reqIds.size).toBe(2);
  });
  it.each([
    ["a plain address", "for ann.smith+shop@example.co.ug now", "for [email] now"],
    ["the end of a sentence", "Sent to Ann_1@Example.com.", "Sent to [email]."],
    ["URL-encoded", "GET /verify?email=ann.smith%40example.com&type=signup", "GET /verify?email=[email]&type=signup"],
    ["our own masked form", "account a•••@example.com", "account [email]"],
    ["an apostrophe and non-Latin letters", "o'brien@example.com, žofia@příklad.cz", "[email], [email]"],
    ["quotes and brackets around it", 'user <ann@example.com> "ben@example.com"', 'user <[email]> "[email]"'],
    ["a phone number as the name", "0772123456@example.com", "[email]"],
    ["a host without a dot", "root@localhost", "[email]"],
    ["cut off after the @", "ann.smith@", "[email]"],
  ])("redacts an email address: %s (B23, invariant 12)", (_what, said, logged) => {
    expect(scrub({ note: said, list: [{ said }] })).toEqual({ note: logged, list: [{ said: logged }] });
  });

  it("leaves text that only holds an @ alone, and stays fast on a long run of letters", () => {
    for (const s of ["@kitabo/contracts", "2 @ 5000", "total 50,000"]) expect(scrub(s)).toBe(s);
    const started = performance.now();
    scrub("a".repeat(100_000));
    scrub(`${"a.".repeat(900)}@${"b.".repeat(100)}`);
    expect(performance.now() - started).toBeLessThan(200);
  });

  it("drops B23 sign-in secrets by key and by shape (ADR-0022)", () => {
    const secret = "A".repeat(21) + "b_-".repeat(7) + "z";
    expect(secret).toHaveLength(43);
    const out = scrub({
      code: "unknown_inbound", // error codes stay readable
      link_token: secret, browser_secret: secret, token_hash: "pkce_abc123", code_hash: "x", wa_me_url: "https://wa.me/256700000123",
      note: `open https://wa.me/256700000123?text=Kitabo%20sign-in%20AB12-CD34 then https://app.test/auth/wa#t=${secret}`,
      said: "my code is 7KQ2-M9XA, or 7KQ2M9XA",
      words: "HELP-DESK HELPDESK 2026-1222 ab12-cd34x",
    });
    expect(out).toEqual({
      code: "unknown_inbound",
      note: "open https://wa.me/2567XXXXX123?text=[redacted] then https://app.test/auth/wa#t=[redacted]",
      said: "my code is [code], or [code]",
      words: "HELP-DESK HELPDESK 2026-1222 ab12-cd34x",
    });
    expect(JSON.stringify(out)).not.toContain(secret);
  });
});

