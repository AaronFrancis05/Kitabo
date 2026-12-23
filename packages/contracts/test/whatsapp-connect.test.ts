import { describe, expect, it } from "vitest";
import { ConnectParams, ConnectStartRequest, ConnectStartResponse, ConnectStatusResponse, DisconnectResponse, ErrorCode } from "../src/index.ts";

const ID = "0b9f8a5e-3c1d-4f2a-9b7e-6d5c4b3a2f10";
const started = {
  connect_id: ID,
  code: "7K3M-9QRT",
  wa_me_url: "https://wa.me/256700000123?text=Connect%207K3M-9QRT",
  expires_at: "2026-12-22T09:10:00.000Z",
};

describe("Connect WhatsApp contracts (B23)", () => {
  it("start takes a shop id only, and drops unknown keys such as user_id", () => {
    expect(ConnectStartRequest.parse({ business_id: ID, user_id: ID })).toEqual({ business_id: ID });
    expect(ConnectStartRequest.safeParse({ business_id: "x" }).success).toBe(false);
    expect(ConnectStartRequest.safeParse({}).success).toBe(false);
  });

  it("accepts a start answer", () => {
    expect(ConnectStartResponse.parse(started)).toEqual(started);
  });

  it.each([
    ["a code without its dash", { code: "7K3M9QRT" }],
    ["a code with a letter outside the alphabet", { code: "7K3M-9QRO" }],
    ["a link to another host", { wa_me_url: "https://evil.test/256700000123" }],
    ["a plain http link", { wa_me_url: "http://wa.me/256700000123" }],
    ["an expiry that is no instant", { expires_at: "2026-12-22" }],
  ])("rejects %s", (_label, patch) => {
    expect(ConnectStartResponse.safeParse({ ...started, ...patch }).success).toBe(false);
  });

  it("status and disconnect answer known words only", () => {
    for (const status of ["waiting", "confirming", "connected", "declined", "expired"]) expect(ConnectStatusResponse.safeParse({ status }).success).toBe(true);
    expect(ConnectStatusResponse.safeParse({ status: "void" }).success).toBe(false);
    for (const status of ["disconnected", "not_connected"]) expect(DisconnectResponse.safeParse({ status }).success).toBe(true);
    expect(DisconnectResponse.safeParse({ status: "ok" }).success).toBe(false);
    expect(ConnectParams.safeParse({ id: "1" }).success).toBe(false);
  });

  it("already_connected is an error code", () => {
    expect(ErrorCode.safeParse("already_connected").success).toBe(true);
  });
});
