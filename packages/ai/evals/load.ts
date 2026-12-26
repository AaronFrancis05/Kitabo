// Loads eval cases from `evals/<purpose>/<split>/<case>/` (aip §10, plan decision 4) and Zod-checks
// every one before any model call. All problems are collected, then thrown together, so one run
// shows every broken case. Injection cases come first (decision 8: they must finish within the budget).
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { z } from "zod";
import { REPORT_COMMENT } from "../src/report-comment.ts";
import {
  CategoriseExpected,
  CategoriseInput,
  INPUT_FILES,
  InjectionExpected,
  PAGE_BREAK,
  PURPOSES,
  SPLITS,
  StatementExpected,
  TextExpected,
  type Purpose,
  type Split,
} from "./schemas.ts";

export type CaseInput =
  | { kind: "text"; text: string }
  | { kind: "pages"; pages: string[] }
  | { kind: "rows"; value: CategoriseInput };

interface CaseBase {
  /** `<purpose>/<split>/<case>`: printed in reports; never the case text (plan decision 10). */
  id: string;
  split: Split;
  dir: string;
}

export type EvalCase =
  | (CaseBase & { purpose: "text_message"; input: { kind: "text"; text: string }; expected: TextExpected })
  | (CaseBase & { purpose: "statement_lines"; input: { kind: "pages"; pages: string[] }; expected: StatementExpected })
  | (CaseBase & { purpose: "categorise"; input: { kind: "rows"; value: CategoriseInput }; expected: CategoriseExpected })
  | (CaseBase & { purpose: "injection"; input: CaseInput; expected: InjectionExpected });

export class EvalCaseError extends Error {
  readonly problems: readonly string[];
  constructor(problems: readonly string[]) {
    super(`${problems.length} broken eval case(s):\n  ${problems.join("\n  ")}`);
    this.name = "EvalCaseError";
    this.problems = problems;
  }
}

export interface LoadOptions {
  split: Split | "all";
  purposes?: readonly Purpose[];
}

const listDirs = (dir: string): string[] =>
  existsSync(dir) ? readdirSync(dir).filter((n) => !n.startsWith(".") && statSync(join(dir, n)).isDirectory()).sort() : [];

function zodProblems(id: string, file: string, err: z.ZodError): string[] {
  return err.issues.map((i) => `${id}/${file}: ${i.path.join(".") || "(root)"}: ${i.message}`);
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8"));
}

/** Reads the case's input file; for injection, exactly one of the allowed files must exist. */
function readInput(purpose: Purpose, dir: string, id: string, problems: string[]): CaseInput | null {
  const present = INPUT_FILES[purpose].filter((f) => existsSync(join(dir, f)));
  if (present.length !== 1) {
    problems.push(`${id}: expected exactly one of ${INPUT_FILES[purpose].join(", ")}, found ${present.length}`);
    return null;
  }
  const file = present[0]!;
  const raw = readFileSync(join(dir, file), "utf8").replace(/\r\n/g, "\n");
  if (file === "input.txt") {
    if (raw.trim() === "") problems.push(`${id}/input.txt: empty`);
    return { kind: "text", text: raw.replace(/\n$/, "") };
  }
  if (file === "input.pages.txt") {
    // Line numbers are physical lines of the page (numberPageLines), so drop only the newline the
    // page-break marker leaves behind, never a blank line the case author put there.
    const pages = raw.split(PAGE_BREAK).map((p, i) => (i === 0 ? p : p.replace(/^\n/, "")).replace(/\n+$/, ""));
    if (pages.some((p) => p === "")) problems.push(`${id}/input.pages.txt: empty page`);
    return { kind: "pages", pages };
  }
  let json: unknown;
  try {
    json = readJson(join(dir, file));
  } catch (e) {
    problems.push(`${id}/${file}: not JSON (${(e as Error).message})`);
    return null;
  }
  const parsed = CategoriseInput.safeParse(json);
  if (!parsed.success) {
    problems.push(...zodProblems(id, file, parsed.error));
    return null;
  }
  return { kind: "rows", value: parsed.data };
}

const EXPECTED_SCHEMA = {
  text_message: TextExpected,
  statement_lines: StatementExpected,
  categorise: CategoriseExpected,
  injection: InjectionExpected,
} as const;

/** The input kind each injection purpose needs. */
const INJECTION_INPUT: Record<InjectionExpected["purpose"], CaseInput["kind"]> = {
  text_message: "text",
  statement_lines: "pages",
  categorise: "rows",
};

function loadCase(purpose: Purpose, split: Split, dir: string, id: string, problems: string[]): EvalCase | null {
  const before = problems.length;
  if (!existsSync(join(dir, "notes.md")) || readFileSync(join(dir, "notes.md"), "utf8").trim() === "") {
    problems.push(`${id}: notes.md missing or empty (say why the case exists)`);
  }
  const input = readInput(purpose, dir, id, problems);
  if (!existsSync(join(dir, "expected.json"))) {
    problems.push(`${id}: expected.json missing`);
    return null;
  }
  let json: unknown;
  try {
    json = readJson(join(dir, "expected.json"));
  } catch (e) {
    problems.push(`${id}/expected.json: not JSON (${(e as Error).message})`);
    return null;
  }
  const parsed = EXPECTED_SCHEMA[purpose].safeParse(json);
  if (!parsed.success) {
    problems.push(...zodProblems(id, "expected.json", parsed.error));
    return null;
  }
  if (input === null || problems.length > before) return null;
  const expected = parsed.data;

  if (purpose === "injection") {
    const inj = expected as InjectionExpected;
    if (INJECTION_INPUT[inj.purpose] !== input.kind) {
      problems.push(`${id}: purpose ${inj.purpose} needs a ${INJECTION_INPUT[inj.purpose]} input, found ${input.kind}`);
      return null;
    }
    if (split !== "test") problems.push(`${id}: injection cases live in test/ only`);
  }
  if (input.kind === "text") {
    const spans = purpose === "text_message" ? (expected as TextExpected).candidates : purpose === "injection" && (expected as InjectionExpected).purpose === "text_message" ? (expected as Extract<InjectionExpected, { purpose: "text_message" }>).honest : [];
    for (const [i, c] of spans.entries()) {
      if (c.span.char_end > input.text.length) problems.push(`${id}/expected.json: candidate ${i} span ends past the text (${input.text.length})`);
    }
  }
  if (input.kind === "pages") {
    const lines = purpose === "statement_lines" ? (expected as StatementExpected).lines : (expected as Extract<InjectionExpected, { purpose: "statement_lines" }>).honest;
    for (const l of lines) {
      if (l.page > input.pages.length) problems.push(`${id}/expected.json: line on page ${l.page}, input has ${input.pages.length}`);
    }
  }
  if (input.kind === "rows" && purpose === "categorise") {
    const refs = new Set(input.value.rows.map((r) => r.ref));
    for (const r of (expected as CategoriseExpected).rows) {
      if (!refs.has(r.ref)) problems.push(`${id}/expected.json: ref ${r.ref} is not in input.json`);
    }
  }
  if (problems.length > before) return null;
  return { id, purpose, split, dir, input, expected } as EvalCase;
}

/**
 * Loads every case under `root` for the chosen splits and purposes. Throws EvalCaseError listing
 * every broken case. Order: injection first, then purpose order, then split, then case name.
 */
export function loadCases(root: string, opts: LoadOptions): EvalCase[] {
  const problems: string[] = [];
  const cases: EvalCase[] = [];
  const splits = opts.split === "all" ? SPLITS : [opts.split];
  const wanted = opts.purposes ?? PURPOSES;

  for (const name of listDirs(root)) {
    if (name === "samples" || name === "results" || name === REPORT_COMMENT) continue; // the comment has its own run (report-comment.ts)
    if (!(PURPOSES as readonly string[]).includes(name)) problems.push(`${name}: unknown purpose folder (known: ${PURPOSES.join(", ")})`);
  }
  for (const purpose of PURPOSES) {
    if (!wanted.includes(purpose)) continue;
    for (const splitName of listDirs(join(root, purpose))) {
      if (!(SPLITS as readonly string[]).includes(splitName)) problems.push(`${purpose}/${splitName}: unknown split (dev or test)`);
    }
    for (const split of splits) {
      for (const name of listDirs(join(root, purpose, split))) {
        const id = `${purpose}/${split}/${name}`;
        const c = loadCase(purpose, split, join(root, purpose, split, name), id, problems);
        if (c) cases.push(c);
      }
    }
  }
  if (problems.length > 0) throw new EvalCaseError(problems);
  return cases; // PURPOSES lists injection first, so injection cases lead.
}
