// B25 · POST /v1/businesses/:businessId/reports/monthly: makes or finds the month's report and answers with a
// 60-second link to its PDF. Mounted after the /v1 JWT check. The role check and the link run as the user, so RLS
// and the bucket's policy stand behind both; only the making uses the system client (SEC-17, SEC-26, SEC-30).
import { Hono } from "hono";
import { MonthlyReportParams, MonthlyReportRequest, MonthlyReportResponse, REPORT_URL_TTL_S } from "@kitabo/contracts";
import { businessDate, resolvePeriod } from "@kitabo/domain";
import type { AppEnv } from "../../context.ts";
import type { UserDbFactory } from "../../db.ts";
import { ApiError } from "../../errors.ts";
import { LIMITS, rateKey } from "../../limits.ts";
import { hit, rateLimitBusiness, rateLimitUser } from "../../middleware/rate-limit.ts";
import { requireRole } from "../../middleware/require-role.ts";
import { userDb } from "../../middleware/user-db.ts";
import { makeReport, type MakeDeps } from "./make.ts";

/** Reports are for the owner and the accountant (domain.md §2); the select policies say the same. */
const REPORT_ROLES = ["owner", "accountant"] as const;

export interface ReportRouteDeps {
  make: Omit<MakeDeps, "beforeNew">;
  /** The shop's time zone, for "today" (invariant 4). */
  business(businessId: string): Promise<{ timezone: string }>;
  userDb: UserDbFactory;
  rateLimitKeySecret: string;
  now: () => number;
}

export function reportRoutes(deps: ReportRouteDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const secret = deps.rateLimitKeySecret;

  app.post("/monthly", userDb(deps.userDb), rateLimitUser(secret, "write"), requireRole(REPORT_ROLES), rateLimitBusiness(secret), async (c) => {
    c.header("Cache-Control", "private, no-store");
    const { businessId } = MonthlyReportParams.parse(c.req.param()); // requireRole has refused anything but a uuid
    const body = MonthlyReportRequest.safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw new ApiError("invalid_request", { detail: "report: body" });

    const [year, month] = body.data.month.split("-").map(Number) as [number, number];
    const { timezone } = await deps.business(businessId);
    const range = resolvePeriod({ year, month }, businessDate(new Date(deps.now()), timezone));
    if (range === null) throw new ApiError("invalid_request", { detail: "report: a future month" });

    const beforeNew = async (id: string) => hit(c, await rateKey(secret, "report-new", id), LIMITS.reportNew);
    const report = await makeReport({ ...deps.make, beforeNew }, businessId, range, c.get("log"));
    if (report.result === "no_records") throw new ApiError("no_records");
    const res: MonthlyReportResponse = MonthlyReportResponse.parse({
      id: report.id, period: range, generated_at: report.generatedAt.toISOString(),
      url: await c.get("db").reportUrl(report.path, REPORT_URL_TTL_S), url_expires_in_s: REPORT_URL_TTL_S,
    });
    return c.json(res);
  });

  return app;
}
