import { describe, expect, it } from "vitest";
import { HealthResponse } from "../src/index.ts";

describe("HealthResponse", () => {
  it("accepts a valid body", () => {
    const body = { status: "ok", env: "test", version: "dev", region: null };
    expect(HealthResponse.parse(body)).toEqual(body);
  });

  it("rejects an unknown env", () => {
    const body = { status: "ok", env: "staging", version: "dev", region: null };
    expect(HealthResponse.safeParse(body).success).toBe(false);
  });
});
