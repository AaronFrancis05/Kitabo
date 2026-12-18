// B21 step 7 · The review loop's words and button ids (plans/B21-review-loop.md D1, D8–D10, ADR-0019).
// Pure: no clock, no env, no I/O. A button id that comes back is untrusted (invariant 10): it is parsed
// strictly here, and the question id in it is checked against the sender's business, contact, step and
// row state by `review_answer` / `review_rule` (SEC-07). Texts stay under 600 characters and show only a
// stored display name (cleaned again, ≤ 40) or a masked phone, never a raw number (invariant 12).
import type { CategoryPack } from "@kitabo/ai";
import { currencyCode, money, type Direction, type Kind } from "@kitabo/domain";
import { formatMoney } from "@kitabo/domain/display";
import { fold, type InboundView } from "../whatsapp/onboarding/input.ts";
import type { ReplyButton } from "../whatsapp/messenger.ts";
import { MAX_REPLY_CHARS } from "../whatsapp/send.ts";
import { safeText } from "./plan.ts";

/** The kinds step 2 offers, per direction (D1). Other kinds are for the web (F08). */
export const CHANGE_KINDS = {
  in: ["sale", "loan_in", "capital_in"],
  out: ["stock_purchase", "expense", "drawing"],
} as const satisfies Record<Direction, readonly Kind[]>;
export type ChangeKind = (typeof CHANGE_KINDS)[Direction][number];
const ALL_CHANGE_KINDS: readonly string[] = [...CHANGE_KINDS.in, ...CHANGE_KINDS.out];

export type ReviewStep = "guess" | "change" | "rule";
/** y yes · c no, change · x not mine · k:<kind> step 2 · ry / rn rule yes / no (D8). */
export type ReviewAction = "y" | "c" | "x" | `k:${ChangeKind}` | "ry" | "rn";

/** The step an action answers: a tap meant for another step is stale, never applied. */
export function stepOf(a: ReviewAction): ReviewStep {
  if (a === "ry" || a === "rn") return "rule";
  return a.startsWith("k:") ? "change" : "guess";
}

// ---------------------------------------------------------------- button ids (D8)

const ID = /^rv:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):(y|c|x|ry|rn|k:[a-z_]{1,20})$/;

export function buttonId(questionId: string, a: ReviewAction): string {
  return `rv:${questionId}:${a}`;
}

/** A review tap: `rv:<uuid>:<action>` with a known action, else null. */
export function parseButtonId(id: string): { questionId: string; action: ReviewAction } | null {
  const m = ID.exec(id);
  if (!m) return null;
  const action = m[2]!;
  if (action.startsWith("k:") && !ALL_CHANGE_KINDS.includes(action.slice(2))) return null;
  return { questionId: m[1]!, action: action as ReviewAction };
}

const obj = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

export type ReviewInput =
  | { kind: "tap"; questionId: string; action: ReviewAction }
  | { kind: "text"; text: string }
  | { kind: "other" };

/** The inbound message as the review intercept sees it. Any other button id is `other`. */
export function reviewInput(msg: InboundView): ReviewInput {
  const p = obj(msg.payload);
  if (msg.type === "interactive") {
    const id = obj(obj(p?.interactive)?.button_reply)?.id;
    const tap = typeof id === "string" ? parseButtonId(id) : null;
    return tap ? { kind: "tap", ...tap } : { kind: "other" };
  }
  if (msg.type === "text") {
    const body = obj(p?.text)?.body;
    if (typeof body === "string" && body.length <= 200 && body.trim() !== "") return { kind: "text", text: body };
  }
  return { kind: "other" };
}

// ---------------------------------------------------------------- typed answers (D10)

const TYPED_GUESS: ReadonlyArray<readonly [ReviewAction, readonly string[]]> = [
  ["y", ["yes", "y", "1", "right", "correct"]],
  ["c", ["no change", "no", "change", "2", "wrong"]],
  ["x", ["not mine", "3"]],
];
const TYPED_RULE: ReadonlyArray<readonly [ReviewAction, readonly string[]]> = [
  ["ry", ["yes", "y", "1"]],
  ["rn", ["no", "n", "2"]],
];
const TYPED_KIND: Record<ChangeKind, readonly string[]> = {
  sale: ["sale", "1"],
  loan_in: ["loan", "2"],
  capital_in: ["my own money", "own money", "3"],
  stock_purchase: ["stock", "1"],
  expense: ["expense", "2"],
  drawing: ["my own use", "own use", "3"],
};

/**
 * The answer typed text gives to the open question, or null: then the text is not an answer and goes
 * on to the upload path (D10). Only the button title, its number or a short word count.
 */
export function typedAction(step: ReviewStep, direction: Direction, text: string): ReviewAction | null {
  const f = fold(text);
  if (step === "change") {
    for (const k of CHANGE_KINDS[direction]) if (TYPED_KIND[k].includes(f)) return `k:${k}`;
    return null;
  }
  for (const [a, words] of step === "rule" ? TYPED_RULE : TYPED_GUESS) if (words.includes(f)) return a;
  return null;
}

// ---------------------------------------------------------------- pack lookups

/** The category step 2 files a kind under (D1): the direction's default if it has that kind, else the one category for it. */
export function changeCategory(pack: CategoryPack, kind: ChangeKind, direction: Direction): string | null {
  const d = pack.defaults[direction];
  if (d.kind === kind) return d.category_code;
  const fits = pack.categories.filter((c) => !c.archived && c.allowed_kinds.includes(kind));
  return fits.length === 1 ? fits[0]!.code : null;
}

const categoryName = (pack: CategoryPack, code: string | null | undefined): string | null =>
  (code ? pack.seed.find((c) => c.code === code)?.name_en : null) ?? null;

// ---------------------------------------------------------------- texts

/** What review_next returns (migration 3). */
export interface ReviewQuestionView {
  question_id: string;
  step: ReviewStep;
  guess: { kind?: string; category_code?: string | null };
  amount_minor: string;
  currency: string;
  direction: Direction;
  business_date: string;
  counterparty: string | null;
}

const KIND_WORD: Record<Kind, string> = {
  sale: "a sale",
  other_income: "other income",
  stock_purchase: "stock",
  expense: "an expense",
  fee: "a charge",
  transfer: "a transfer",
  drawing: "your own use",
  capital_in: "your own money",
  loan_in: "a loan",
  loan_repayment: "a loan repayment",
};
const kindWord = (k: string | undefined): string => (k && k in KIND_WORD ? KIND_WORD[k as Kind] : "something else");

const BUTTON_TITLE: Record<ChangeKind, string> = {
  sale: "Sale",
  loan_in: "Loan",
  capital_in: "My own money",
  stock_purchase: "Stock",
  expense: "Expense",
  drawing: "My own use",
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-03-05" → "5 Mar 2026". */
export function shortDate(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) return isoDate.slice(0, 10);
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1] ?? m[2]} ${m[1]}`;
}

/** "UGX 80,000": the amount as the bigint it is (invariant 3), the code rather than a local symbol. */
export function amountText(minor: string, currency: string, exponent: number): string {
  if (!/^\d{1,18}$/.test(minor)) throw new RangeError("amountText: amount_minor is not a whole number");
  return formatMoney(money(BigInt(minor), currencyCode(currency)), "en", exponent).replace(/ /g, " ");
}

/** A name as the texts show it: cleaned of phone numbers and clipped to 40 (invariant 12). */
export const shownName = (name: string | null | undefined): string | null => {
  const s = name ? safeText(name, 40) : "";
  return s === "" ? null : s;
};

const check = (text: string): string => {
  if ([...text].length > MAX_REPLY_CHARS) throw new Error("review: over the reply limit");
  return text;
};

export interface ReviewMessage {
  body: string;
  buttons: ReplyButton[];
}

/** The question for one row, with its buttons (D1, D2). */
export function questionMessage(q: ReviewQuestionView, pack: CategoryPack, exponent: number): ReviewMessage {
  const name = shownName(q.counterparty);
  if (q.step === "rule") {
    const cat = categoryName(pack, q.guess.category_code) ?? kindWord(q.guess.kind);
    const who = name ?? "this person";
    return {
      body: check(`That's twice you've told me ${who} is ${cat}. Should I always put ${who} under ${cat}?`),
      buttons: [
        { id: buttonId(q.question_id, "ry"), title: "Yes" },
        { id: buttonId(q.question_id, "rn"), title: "No" },
      ],
    };
  }
  const verb = q.direction === "in" ? "you received" : "you paid";
  const prep = q.direction === "in" ? "from" : "to";
  const line = `${shortDate(q.business_date)}: ${verb} ${amountText(q.amount_minor, q.currency, exponent)}${name ? ` ${prep} ${name}` : ""}.`;
  if (q.step === "change") {
    return {
      body: check(`${line}\nWhat was it?`),
      buttons: CHANGE_KINDS[q.direction].map((k) => ({ id: buttonId(q.question_id, `k:${k}`), title: BUTTON_TITLE[k] })),
    };
  }
  const cat = categoryName(pack, q.guess.category_code);
  const guess = kindWord(q.guess.kind) + (cat && q.guess.category_code !== "uncategorised" && fold(cat) !== fold(kindWord(q.guess.kind)) ? ` (${cat})` : "");
  return {
    body: check(`${line}\nI think it's ${guess}. Is that right?`),
    buttons: [
      { id: buttonId(q.question_id, "y"), title: "Yes" },
      { id: buttonId(q.question_id, "c"), title: "No, change" },
      { id: buttonId(q.question_id, "x"), title: "Not mine" },
    ],
  };
}

/** What review_answer / review_rule return (migration 3). */
export interface ReviewResult {
  result: "confirmed" | "changed" | "rejected" | "change" | "stale" | "foreign" | "rule_created" | "rule_declined";
  kind?: string;
  category_code?: string | null;
  offer_rule?: boolean;
  rule_question_id?: string;
  counterparty?: string | null;
  replay?: boolean;
}

export const STALE_TEXT = "I already have your answer for that one.";

/** The reply to an answer, or null: "change" re-asks the question, "foreign" gets no reply (D9). */
export function answerReply(r: ReviewResult, pack: CategoryPack): string | null {
  switch (r.result) {
    case "confirmed":
    case "changed":
      return check(`Got it: ${kindWord(r.kind)}.`);
    case "rejected":
      return "OK, I've left it out of your books.";
    case "rule_created": {
      const cat = categoryName(pack, r.category_code) ?? kindWord(r.kind);
      return check(`Done. From now on I'll put ${shownName(r.counterparty) ?? "them"} under ${cat}.`);
    }
    case "rule_declined":
      return "OK, I'll keep asking.";
    case "stale":
      return STALE_TEXT;
    case "change":
    case "foreign":
      return null;
  }
}
