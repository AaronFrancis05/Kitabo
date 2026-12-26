import { z } from "zod";

/** How long a report's link works (SEC-30). */
export const REPORT_URL_TTL_S = 60;

/** Path params of `/v1/businesses/:businessId/reports/monthly`. */
export const MonthlyReportParams = z.object({ businessId: z.uuid() });

/** Body of `POST /v1/businesses/:businessId/reports/monthly`. The running month gives the month so far. */
export const MonthlyReportRequest = z.object({
  month: z.string().regex(/^20[0-9]{2}-(0[1-9]|1[0-2])$/, "a month such as 2026-11"),
}).strict();
export type MonthlyReportRequest = z.infer<typeof MonthlyReportRequest>;

/** The report's PDF, ready to download. Asking again with nothing changed gives the same `id`. */
export const MonthlyReportResponse = z.object({
  id: z.uuid(),
  period: z.object({ start: z.iso.date(), end: z.iso.date() }), // Africa/Kampala days (invariant 4)
  generated_at: z.iso.datetime({ offset: true }),
  url: z.url(),
  url_expires_in_s: z.literal(REPORT_URL_TTL_S),
});
export type MonthlyReportResponse = z.infer<typeof MonthlyReportResponse>;
