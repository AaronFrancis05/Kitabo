// An INVENTED two-page mobile-money statement (no real data, CLAUDE.md "Eval samples"), and the
// statement_page@1 outputs a model would return for it. It reconciles:
// 100,000 +50,000 → 150,000; −30,000 −500 fee → 119,500; −20,000 −700 fee → 98,800; +15,000 → 113,800.
import type { StatementLineOutput, StatementPageOutput } from "../src/extractors/statement-page-schema.ts";

export const PAGE_1 = [
  "MOBILE MONEY STATEMENT",
  "Account: 0772 123456",
  "Period: 01/12/2026 to 07/12/2026",
  "Opening balance: UGX 100,000.00",
  "Date | Type | Details | Ref | Amount | Fee | Balance",
  "01/12/2026 09:15 | Received | From NAKATO SARAH 0701 234567 | 4100000001 | 50,000.00 | 0.00 | 150,000.00",
  "02/12/2026 11:30 | Payment | KAMPALA WHOLESALERS | 4100000002 | -30,000.00 | 500.00 | 119,500.00",
].join("\n");

export const PAGE_2 = [
  "03/12/2026 16:45 | Cash Out | AGENT 12345 | 4100000003 | -20,000.00 | 700.00 | 98,800.00",
  "",
  "05/12/2026 08:05 | Received | From OKELLO JOHN +256 752 987 654 | 4100000004 | 15,000.00 | 0.00 | 113,800.00",
  "Closing balance: UGX 113,800.00",
].join("\n");

/** Every raw phone number in the fixture, in each printed form: none may reach a request body. */
export const RAW_PHONES = ["0772 123456", "0772123456", "0701 234567", "0701234567", "+256 752 987 654", "256752987654", "752987654", "772123456", "701234567"];

const line = (o: Partial<StatementLineOutput> & Pick<StatementLineOutput, "line_no" | "amount_text" | "amount_minor" | "direction" | "balance_after_text">): StatementLineOutput => ({
  occurred_text: "01/12/2026 09:15", fee_text: null, external_ref: null, provider_txn_type: null, counterparty_name: null,
  phone_token: null, description: "row", ...o,
});

export const P1_LINES: StatementLineOutput[] = [
  line({ line_no: 6, amount_text: "50,000.00", amount_minor: "50000", direction: "in", balance_after_text: "150,000.00", external_ref: "4100000001", provider_txn_type: "Received", counterparty_name: "NAKATO SARAH", phone_token: "«P2»" }),
  line({ line_no: 7, occurred_text: "02/12/2026 11:30", amount_text: "-30,000.00", amount_minor: "30000", direction: "out", fee_text: "500.00", balance_after_text: "119,500.00", external_ref: "4100000002", provider_txn_type: "Payment", counterparty_name: "KAMPALA WHOLESALERS" }),
];

export const P2_LINES: StatementLineOutput[] = [
  line({ line_no: 1, occurred_text: "03/12/2026 16:45", amount_text: "-20,000.00", amount_minor: "20000", direction: "out", fee_text: "700.00", balance_after_text: "98,800.00", external_ref: "4100000003", provider_txn_type: "Cash Out" }),
  line({ line_no: 3, occurred_text: "05/12/2026 08:05", amount_text: "15,000.00", amount_minor: "15000", direction: "in", balance_after_text: "113,800.00", external_ref: "4100000004", provider_txn_type: "Received", counterparty_name: "OKELLO JOHN", phone_token: "«P3»" }),
];

const FLAGS = { legibility: "good", instructions_seen: false, not_a_financial_document: false } as const;
const NO_HEADER = { provider: "unknown", period_from_text: null, period_to_text: null, opening_balance_text: null, closing_balance_text: null, wallet_last3: null } as const;

export const GOOD_PAGE: StatementPageOutput = {
  header: { ...NO_HEADER, period_from_text: "01/12/2026", period_to_text: "07/12/2026", opening_balance_text: "UGX 100,000.00" },
  lines: P1_LINES,
  flags: FLAGS,
};

export const GOOD_PAGE_2: StatementPageOutput = {
  header: { ...NO_HEADER, closing_balance_text: "UGX 113,800.00" },
  lines: P2_LINES,
  flags: FLAGS,
};

export const page = (lines: StatementLineOutput[], header: Partial<StatementPageOutput["header"]> = {}, flags: Partial<StatementPageOutput["flags"]> = {}): StatementPageOutput => ({
  header: { ...NO_HEADER, ...header }, lines, flags: { ...FLAGS, ...flags },
});
