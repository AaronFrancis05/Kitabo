import type { MoneyValue } from "../ui/money.tsx";

const ugx = (minor: string): MoneyValue => ({ minor, currency: "UGX" });

/** The sample shop, the same one as on every approved screen. e2e/landing.spec.ts compares it with design/d6/strings.json. */
export const week = {
  range: "14 Dec to 20 Dec",
  sentOn: "Mon 21 Dec",
  sentAt: "08:00",
  earned: ugx("652000"),
  moneyIn: ugx("1120500"),
  moneyOut: ugx("468500"),
  waiting: { count: 3, amount: ugx("143000") },
};

export const payment = {
  who: "Nile Wholesalers",
  amount: ugx("190000"),
  category: "Stock",
  account: "MTN",
  day: "Sat 19 Dec",
  date: "19 Dec",
  time: "10:55",
  source: "MTN statement",
  where: "Page 2, line 8",
  before: { date: "18 Dec", who: "2567XXXXX418", amount: ugx("80000") },
  balance: ugx("312750"),
  after: { date: "19 Dec", who: "Sending charge", amount: ugx("1250") },
  checks: ["Matches your statement balance", "Has its own transaction ID", "Same category as the last 2 times"],
};
