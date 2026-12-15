import { describe, expect, it } from "vitest";
import { checkCaps, startOfKampalaDay, type Caps } from "../src/caps.ts";
import { CapReached } from "../src/errors.ts";
import { memoryLog, MemoryUsageStore } from "./helpers.ts";

const BIZ = "00000000-0000-4000-8000-000000000001";
const CAPS: Caps = { businessDailyMicroUsd: 500_000n, globalDailyMicroUsd: 20_000_000n };

async function check(spent: { business: bigint; global: bigint }, now = new Date("2026-12-15T09:00:00Z"), caps = CAPS, rand = 0) {
  const store = new MemoryUsageStore();
  store.spent = spent;
  const log = memoryLog();
  const err = await checkCaps({ store, caps, businessId: BIZ, now, rand, log }).then(() => null, (e: unknown) => e);
  return { err, log, store };
}

describe("startOfKampalaDay (00:00 Kampala = 21:00 UTC the day before)", () => {
  it.each([
    ["2026-12-15T09:00:00Z", "2026-12-14T21:00:00.000Z"],
    ["2026-12-15T20:59:59.999Z", "2026-12-14T21:00:00.000Z"],
    ["2026-12-15T21:00:00Z", "2026-12-15T21:00:00.000Z"], // exactly midnight Kampala
    ["2026-12-15T21:00:00.001Z", "2026-12-15T21:00:00.000Z"],
    ["2026-12-31T22:30:00Z", "2026-12-31T21:00:00.000Z"], // New Year in Kampala
  ])("%s → %s", (now, start) => {
    expect(startOfKampalaDay(new Date(now)).toISOString()).toBe(start);
  });

  it("queries spend since that instant", async () => {
    const { store } = await check({ business: 0n, global: 0n }, new Date("2026-12-15T21:30:00Z"));
    expect(store.sinces[0]!.toISOString()).toBe("2026-12-15T21:00:00.000Z");
  });
});

describe("checkCaps", () => {
  it("passes quietly below 80%", async () => {
    const { err, log } = await check({ business: 399_999n, global: 15_999_999n });
    expect(err).toBeNull();
    expect(log.lines).toEqual([]);
  });

  it("at 79% of either cap: no alert", async () => {
    const { err, log } = await check({ business: 395_000n, global: 15_800_000n });
    expect(err).toBeNull();
    expect(log.lines).toHaveLength(0);
  });

  it("at 80% of the business cap: one alert with business id only", async () => {
    const { err, log } = await check({ business: 400_000n, global: 400_000n });
    expect(err).toBeNull();
    expect(log.lines).toEqual([{ level: "warn", event: "ai_spend_threshold", fields: { scope: "business", business_id: BIZ } }]);
  });

  it("at 80% of the global cap: a global alert", async () => {
    const { err, log } = await check({ business: 0n, global: 16_000_000n });
    expect(err).toBeNull();
    expect(log.lines).toEqual([{ level: "warn", event: "ai_spend_threshold", fields: { scope: "global" } }]);
  });

  it("at 100% of the business cap: CapReached until 00:00 Kampala + jitter", async () => {
    const { err } = await check({ business: 500_000n, global: 500_000n }, new Date("2026-12-15T09:00:00Z"), CAPS, 0.5);
    expect(err).toBeInstanceOf(CapReached);
    expect(err).toMatchObject({ scope: "business", untilMs: Date.parse("2026-12-15T21:15:00Z") });
  });

  it("at 100% of the global cap: CapReached for every business, scope global", async () => {
    const { err } = await check({ business: 0n, global: 20_000_000n });
    expect(err).toMatchObject({ scope: "global" });
  });

  it("defers across the 21:00 UTC boundary to the next Kampala midnight", async () => {
    const { err } = await check({ business: 600_000n, global: 600_000n }, new Date("2026-12-15T21:00:00Z"));
    expect((err as CapReached).untilMs).toBe(Date.parse("2026-12-16T21:00:00Z"));
    const before = await check({ business: 600_000n, global: 600_000n }, new Date("2026-12-15T20:59:59Z"));
    expect((before.err as CapReached).untilMs).toBe(Date.parse("2026-12-15T21:00:00Z"));
  });

  it("a cap of 0 blocks every call", async () => {
    const { err } = await check({ business: 0n, global: 0n }, undefined, { businessDailyMicroUsd: 0n, globalDailyMicroUsd: 20_000_000n });
    expect(err).toMatchObject({ scope: "business" });
    const g = await check({ business: 0n, global: 0n }, undefined, { businessDailyMicroUsd: 500_000n, globalDailyMicroUsd: 0n });
    expect(g.err).toMatchObject({ scope: "global" });
  });
});
