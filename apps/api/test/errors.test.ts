import { describe, expect, it } from "vitest";
import { ErrorResponse } from "@kitabo/contracts";
import { ApiError } from "../src/errors.ts";
import { testApp } from "./helpers.ts";

function app() {
  const a = testApp();
  a.get("/boom", () => {
    throw new Error("select * from secret where phone = '256772123456'");
  });
  a.get("/forbidden", () => {
    throw new ApiError("forbidden", { detail: "role staff lacks owner" });
  });
  a.get("/limited", () => {
    throw new ApiError("rate_limited", { retryAfterS: 17 });
  });
  return a;
}

describe("errors and request IDs (SEC-16)", () => {
  it("hides an unexpected error behind a generic 500 whose request_id matches the header", async () => {
    const res = await app().request("/boom");
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toMatch(/select|secret|256772123456|Error|at /);
    const body = ErrorResponse.parse(JSON.parse(text));
    expect(body.code).toBe("internal");
    expect(body.request_id).toBe(res.headers.get("x-request-id"));
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("returns an ApiError's fixed message, never its detail", async () => {
    const res = await app().request("/forbidden");
    expect(res.status).toBe(403);
    const text = await res.text();
    expect(text).not.toContain("staff");
    expect(ErrorResponse.parse(JSON.parse(text))).toMatchObject({ code: "forbidden", message: "Forbidden" });
  });

  it("sets Retry-After on a 429", async () => {
    const res = await app().request("/limited");
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("17");
  });

  it("gives a 404 the same body shape", async () => {
    const res = await app().request("/nope");
    expect(res.status).toBe(404);
    const body = ErrorResponse.parse(await res.json());
    expect(body).toMatchObject({ code: "not_found", message: "Not found" });
    expect(body.request_id).toBe(res.headers.get("x-request-id"));
  });

  it("ignores an incoming X-Request-Id and issues a fresh UUID per request", async () => {
    const a = app();
    const injected = "attacker-chosen-id";
    const r1 = await a.request("/health", { headers: { "X-Request-Id": injected } });
    const r2 = await a.request("/health");
    const id1 = r1.headers.get("x-request-id");
    expect(id1).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(id1).not.toBe(injected);
    expect(id1).not.toBe(r2.headers.get("x-request-id"));
  });
});
