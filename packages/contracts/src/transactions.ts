import { z } from "zod";
import { MoneyWire } from "./money.ts";

export const TxnKind = z.enum([
  "sale", "other_income", "stock_purchase", "expense", "fee",
  "transfer", "drawing", "capital_in", "loan_in", "loan_repayment",
]);
export const TxnDirection = z.enum(["in", "out"]);
export const TxnStatus = z.enum(["needs_review", "confirmed", "rejected", "merged"]);

/** Path params of `/v1/businesses/:businessId/transactions/:id`. */
export const TransactionParams = z.object({
  businessId: z.uuid(),
  id: z.uuid(),
});
export type TransactionParams = z.infer<typeof TransactionParams>;

/** Body of `GET /v1/businesses/:businessId/transactions/:id`. */
export const TransactionSummary = z.object({
  id: z.uuid(),
  business_id: z.uuid(),
  kind: TxnKind,
  direction: TxnDirection,
  amount: MoneyWire,
  occurred_at: z.iso.datetime({ offset: true }),
  business_date: z.iso.date(), // Africa/Kampala (invariant 4)
  status: TxnStatus,
  confidence_bp: z.int().min(0).max(10000),
});
export type TransactionSummary = z.infer<typeof TransactionSummary>;
