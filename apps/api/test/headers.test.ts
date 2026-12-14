import { describe, expect, it } from "vitest";
import { ErrorResponse } from "@kitabo/contracts";
import { MAX_BODY_BYTES } from "../src/app.ts";
import { TEST_ENV_SOURCE, testApp } from "./helpers.ts";

const WEB = TEST_ENV_SOURCE.WEB_ORIGIN;

function app() {
  const a = testApp();
  a.post("/echo", async (c) => c.json({ bytes: (await c.req.text()).length }));
  return a;
}

describe("security headers (SEC-12 API half)", () => {
  it("sets HSTS, nosniff, a deny-all CSP and a Permissions-Policy on /health", async () => {
    const res = await app().request("/health");
    expect(res.status).toBe(200);
    expect(res.headers.get("strict-transport-security")).toMatch(/max-age=\d+/);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toBe("default-src 'none'; frame-ancestors 'none'");
    expect(res.headers.get("permissions-policy")).toMatch(/camera=\(\)/);
    expect(res.headers.get("x-powered-by")).toBeNull();
  });

  it("sets the same headers on an error response", async () => {
    const res = await app().request("/nope");
    expect(res.headers.get("content-security-policy")).toBe("default-src 'none'; frame-ancestors 'none'");
  });
});

describe("CORS", () => {
  it("allows only WEB_ORIGIN and exposes X-Request-Id", async () => {
    const ok = await app().request("/health", { headers: { Origin: WEB } });
    expect(ok.headers.get("access-control-allow-origin")).toBe(WEB);
    expect(ok.headers.get("access-control-expose-headers")).toMatch(/X-Request-Id/i);
    const evil = await app().request("/health", { headers: { Origin: "https://evil.example" } });
    expect(evil.headers.get("access-control-allow-origin")).not.toBe("https://evil.example");
  });

  it("answers a preflight from WEB_ORIGIN", async () => {
    const res = await app().request("/echo", {
      method: "OPTIONS",
      headers: { Origin: WEB, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization,content-type" },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe(WEB);
    expect(res.headers.get("access-control-allow-credentials")).toBeNull();
  });
});

describe("Origin guard (SEC-11)", () => {
  it("refuses a write from another origin with 403", async () => {
    const res = await app().request("/echo", { method: "POST", body: "{}", headers: { Origin: "https://evil.example" } });
    expect(res.status).toBe(403);
    expect(ErrorResponse.parse(await res.json()).code).toBe("forbidden");
  });

  it("refuses a cross-site write with no Origin", async () => {
    const res = await app().request("/echo", { method: "POST", body: "{}", headers: { "Sec-Fetch-Site": "cross-site" } });
    expect(res.status).toBe(403);
  });

  it("refuses a cross-site write even with Sec-Fetch-Site spoofed as same-site", async () => {
    const res = await app().request("/echo", { method: "POST", body: "{}", headers: { Origin: "https://evil.example", "Sec-Fetch-Site": "same-site" } });
    expect(res.status).toBe(403);
  });

  it.each([
    ["the web app (cross-site to the API)", { Origin: WEB, "Sec-Fetch-Site": "cross-site" }],
    ["a same-origin request", { "Sec-Fetch-Site": "same-origin" }],
    ["a non-browser client", {}],
  ])("lets %s write", async (_name, headers) => {
    const res = await app().request("/echo", { method: "POST", body: "{}", headers });
    expect(res.status).toBe(200);
  });

  it("does not guard reads", async () => {
    const res = await app().request("/health", { headers: { Origin: "https://evil.example", "Sec-Fetch-Site": "cross-site" } });
    expect(res.status).toBe(200);
  });
});

describe("body limit (SEC-46)", () => {
  it("accepts 1 MB and refuses 2 MB with 413", async () => {
    const ok = await app().request("/echo", { method: "POST", body: "a".repeat(MAX_BODY_BYTES) });
    expect(ok.status).toBe(200);
    const big = await app().request("/echo", { method: "POST", body: "a".repeat(2 * MAX_BODY_BYTES) });
    expect(big.status).toBe(413);
    expect(ErrorResponse.parse(await big.json()).code).toBe("payload_too_large");
  });

  it("refuses an oversized Content-Length before reading", async () => {
    const res = await app().request("/echo", { method: "POST", body: "{}", headers: { "Content-Length": String(2 * MAX_BODY_BYTES) } });
    expect(res.status).toBe(413);
  });
});
