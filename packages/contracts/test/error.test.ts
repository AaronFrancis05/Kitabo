import { describe, expect, it } from "vitest";
import { ErrorResponse } from "../src/index.ts";

describe("ErrorResponse", () => {
  it("accepts a valid body", () => {
    const body = { code: "not_found", message: "Not found", request_id: "0b9f8a5e-3c1d-4f2a-9b7e-6d5c4b3a2f10" };
    expect(ErrorResponse.parse(body)).toEqual(body);
  });

  it("rejects an unknown code and a missing request_id", () => {
    expect(ErrorResponse.safeParse({ code: "teapot", message: "x", request_id: "0b9f8a5e-3c1d-4f2a-9b7e-6d5c4b3a2f10" }).success).toBe(false);
    expect(ErrorResponse.safeParse({ code: "internal", message: "x" }).success).toBe(false);
  });
});
