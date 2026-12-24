// B31 · Is this message a question about the books, and which one? (plan B31 D2, D4, D6, D10.) Pure: a list of
// phrases from the country pack, no model. The whole message must be a question: one word that isn't in the
// pack, or any number except a year after a month, and it is null, so a payment is never swallowed. A missed
// question costs one help reply.
import type { NamedPeriod } from "@kitabo/domain";
import { z } from "zod";
import { fold } from "../whatsapp/onboarding/input.ts";

export const MAX_QUESTION_CHARS = 120;

export type Question =
  | { type: "sales" | "costs" | "profit"; period: NamedPeriod }
  | { type: "category"; category: string; period: NamedPeriod }
  /** The month's PDF (B25). Only a month is a report's period; the reply says so for any other. */
  | { type: "report"; period: NamedPeriod }
  | { type: "tax" };

const Phrases = z.array(z.string().min(1).refine((p) => p === fold(p), "phrases are written folded"));
/** `alone`: enough without a question word ("sales today"). `asked`: needs one ("paid today" may be a record). */
const Measure = z.object({ alone: Phrases, asked: Phrases }).strict();
const Language = z.object({
  language: z.string().min(2),
  verified: z.boolean(),
  checked: z.iso.date(),
  source: z.string().min(1),
  cues: Phrases,
  measures: z.object({ sales: Measure, costs: Measure, profit: Measure, flow: Measure, tax: Measure, report: Measure }).strict(),
  categories: z.record(z.string().regex(/^[a-z][a-z0-9_]*$/), Phrases),
  periods: z.object({ today: Phrases, yesterday: Phrases, this_week: Phrases, last_week: Phrases, this_month: Phrases, last_month: Phrases }).strict(),
  months: z.record(z.string().regex(/^([1-9]|1[0-2])$/), Phrases),
  fillers: Phrases,
}).strict();
const Pack = z.object({ checked: z.iso.date(), source: z.string().min(1), languages: z.array(Language) }).strict();

type MeasureName = keyof z.infer<typeof Language>["measures"];
type Meaning =
  | { is: "cue" } | { is: "filler" }
  | { is: "measure"; measure: MeasureName; alone: boolean }
  | { is: "category"; category: string }
  | { is: "period"; period: Extract<NamedPeriod, string> }
  | { is: "month"; month: number };
type Entry = { words: string[]; meaning: Meaning };
/** One list per checked language, longest phrase first. */
export type QuestionPack = readonly (readonly Entry[])[];

/** Throws on a bad pack, or on a phrase with two meanings. Languages not yet checked are left out (D10). */
export function validateQuestionPack(raw: unknown): QuestionPack {
  return Pack.parse(raw).languages.filter((l) => l.verified).map((l) => {
    const seen = new Set<string>();
    const entries: Entry[] = [];
    const put = (phrases: readonly string[], meaning: Meaning) => {
      for (const p of phrases) {
        if (seen.has(p)) throw new Error(`questions: "${p}" is listed twice (${l.language})`);
        seen.add(p);
        entries.push({ words: p.split(" "), meaning });
      }
    };
    put(l.cues, { is: "cue" });
    put(l.fillers, { is: "filler" });
    for (const [measure, m] of Object.entries(l.measures)) {
      put(m.alone, { is: "measure", measure: measure as MeasureName, alone: true });
      put(m.asked, { is: "measure", measure: measure as MeasureName, alone: false });
    }
    for (const [category, words] of Object.entries(l.categories)) put(words, { is: "category", category });
    for (const [period, words] of Object.entries(l.periods)) put(words, { is: "period", period: period as Extract<NamedPeriod, string> });
    for (const [month, words] of Object.entries(l.months)) put(words, { is: "month", month: Number(month) });
    return entries.sort((a, b) => b.words.length - a.words.length);
  });
}

/** Every meaning in the message, each word used once, longest phrases first. Null: a word is left over. */
function meanings(words: readonly string[], entries: readonly Entry[]): (Meaning | { is: "year"; year: number })[] | null {
  const used = words.map(() => false);
  const found: (Meaning | { is: "year"; year: number })[] = [];
  for (const e of entries) {
    for (let i = 0; i + e.words.length <= words.length; i++) {
      if (!e.words.every((w, k) => !used[i + k] && words[i + k] === w)) continue;
      used.fill(true, i, i + e.words.length);
      found.push(e.meaning);
      const next = i + e.words.length;
      if (e.meaning.is === "month" && !used[next] && /^20\d\d$/.test(words[next] ?? "")) {
        used[next] = true;
        found.push({ is: "year", year: Number(words[next]) });
      }
    }
  }
  return used.every(Boolean) ? found : null;
}

function matchIn(words: readonly string[], entries: readonly Entry[]): Question | null {
  const found = meanings(words, entries);
  if (found === null) return null;
  const all = <K extends (typeof found)[number]["is"]>(is: K) => found.filter((m): m is Extract<(typeof found)[number], { is: K }> => m.is === is);
  const [measures, categories, periods, months] = [all("measure"), all("category"), all("period"), all("month")];
  // Two of anything is a question Kitabo can't answer in one line, or a record next to a question.
  if (measures.length !== 1 || categories.length > 1 || periods.length + months.length > 1) return null;
  const { measure, alone } = measures[0]!;
  const asked = all("cue").length > 0;
  if (!asked && (!alone || categories.length > 0)) return null;

  const year = all("year")[0]?.year;
  const period: NamedPeriod = periods[0]?.period
    ?? (months[0] ? { month: months[0].month, ...(year === undefined ? {} : { year }) }
      : measure === "report" ? "last_month" : "this_month"); // D6; B25 D5: a report is for a finished month
  if (categories[0]) {
    // "How much airtime did I sell?" is about sales of one thing, which the books don't hold.
    return measure === "costs" ? { type: "category", category: categories[0].category, period } : null;
  }
  if (measure === "tax") return { type: "tax" };
  return { type: measure === "flow" ? "profit" : measure, period }; // D4: "money in and out" gets the profit answer
}

/** The question this whole message asks, or null: then it goes to the normal reader. */
export function matchQuestion(text: string, pack: QuestionPack): Question | null {
  if ([...text].length > MAX_QUESTION_CHARS) return null;
  const words = fold(text).split(" ").filter(Boolean);
  if (words.length === 0) return null;
  for (const entries of pack) {
    const q = matchIn(words, entries);
    if (q !== null) return q;
  }
  return null;
}
