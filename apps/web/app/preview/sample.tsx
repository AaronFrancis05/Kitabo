import type { MoneyValue } from "../../src/ui/money.tsx";
import { Day, TransactionList, TransactionRow } from "../../src/ui/transaction-list.tsx";

// Made-up shop, the same one as in Figma (design/d5/strings.json).
export const ugx = (minor: number | string): MoneyValue => ({ minor: String(minor), currency: "UGX" });
export const LONGEST_NAME = "Kikuubo Packaging Supplies and Hardware";

const statement = { kind: "statement", name: "From your MTN statement" } as const;
const airtel = { kind: "statement", name: "From your Airtel statement" } as const;
const voice = { kind: "voice-note", name: "From your voice note" } as const;
const photo = { kind: "receipt-photo", name: "From your receipt photo" } as const;
const text = { kind: "text", name: "From your message" } as const;
const href = "/preview/data";

/** As on the Data page of the Figma file, with each kind of row. */
export const SampleRows = ({ level = 3 }: { level?: 2 | 3 }) => (
  <TransactionList>
    <Day day="Sun 20 Dec" level={level}>
      <TransactionRow kind="payment" href={href} date="20 Dec" who="Milk for the shop" flow="out" amount={ugx(18000)} category="Stock" account="Cash" source={voice} status="review" />
    </Day>
    <Day day="Sat 19 Dec" level={level}>
      <TransactionRow kind="payment" href={href} date="19 Dec" who="Shop sales" flow="in" amount={ugx(189500)} category="Sales" account="Cash" source={voice} />
      <TransactionRow kind="payment" href={href} date="19 Dec" who="Achan Mary" flow="in" amount={ugx(30000)} category="Sales" account="Airtel" source={airtel} />
      <TransactionRow kind="payment" href={href} date="19 Dec" who={LONGEST_NAME} flow="out" amount={ugx(45000)} category="Shop supplies" account="Cash" source={photo} status="review" />
      <TransactionRow kind="payment" href={href} date="19 Dec" who="Nile Wholesalers" flow="out" amount={ugx(190000)} category="Stock" account="MTN" source={statement} />
    </Day>
    <Day day="Thu 17 Dec" level={level}>
      <TransactionRow kind="transfer" href={href} date="17 Dec" who="MTN to Cash" amount={ugx(200000)} account="MTN, Cash" charge={ugx(3500)} />
    </Day>
    <Day day="Wed 16 Dec" level={level}>
      <TransactionRow kind="payment" href={href} date="16 Dec" who="Boda delivery" flow="out" amount={ugx(12500)} category="Transport and delivery" account="Cash" source={text} />
    </Day>
  </TransactionList>
);

/** The longest name with nine digits, each kind of mark. */
export const LongestRows = () => (
  <TransactionList>
    <Day day="Sat 19 Dec" level={3}>
      <TransactionRow kind="payment" href={href} date="19 Dec" who={LONGEST_NAME} flow="out" amount={ugx(150000000)} category="Shop supplies" account="Cash" source={photo} status="review" />
      <TransactionRow kind="payment" href={href} date="19 Dec" who={LONGEST_NAME} flow="in" amount={ugx(150000000)} category="Mobile money charges" account="Cash" source={photo} />
      <TransactionRow kind="payment" href={href} date="19 Dec" who="Boda delivery" flow="out" amount={ugx(12500)} category="Transport and delivery" account="Cash" source={text} status="waiting" />
      <TransactionRow kind="transfer" href={href} date="17 Dec" who="MTN to Cash" amount={ugx(200000)} account="MTN, Cash" charge={ugx(3500)} />
    </Day>
  </TransactionList>
);
