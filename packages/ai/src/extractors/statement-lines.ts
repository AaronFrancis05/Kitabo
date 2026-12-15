// statement_lines_llm (aip §3, §4.2): page text of a statement layout we have no parser for.
// Per page: tokenise phones (invariant 12) → number and chunk the lines → wrapDocument → run()
// (invariants 10, 15) → check every line_no is one we sent. Then the shared engine parses,
// reconciles and re-runs one page if needed (invariants 3, 5, 7). Pure apart from run().
import { ugMsisdn } from "@kitabo/country-packs";
import { wrapDocument, type RandomBytes } from "../document.ts";
import { PhoneTokeniser, type PhonePattern, type PhoneTokenMap } from "../phone-tokens.ts";
import { run, type AiDeps } from "../run.ts";
import { chunkLines, numberPageLines, renderChunk, splitChunk, type NumberedLine } from "./chunk.ts";
import { emptyPageOutput, extractStatement, mergeChunkOutputs, type PageResult, type StatementContext, type StatementExtraction } from "./statement-engine.ts";
import { StatementPage, type StatementPageOutput } from "./statement-page-schema.ts";

export const STATEMENT_LINES_EXTRACTOR = { id: "statement_lines_llm", version: "1.0.0" } as const;
export const STATEMENT_LINES_PROMPT = "statement_lines@1";

export interface StatementLinesContext extends StatementContext {
  /** The country pack's mobile-number pattern; defaults to Uganda's. */
  msisdn?: PhonePattern;
}

export interface StatementLinesDeps extends AiDeps {
  /** For the document nonce; tests pass a fixed source. */
  randomBytes?: RandomBytes;
}

/** The token map stays in worker memory: never logged, stored or sent (aip §5.4). */
export type StatementLinesResult = StatementExtraction & { phoneTokens: PhoneTokenMap };

export async function statementLinesLlm(pages: readonly string[], ctx: StatementLinesContext, deps: StatementLinesDeps): Promise<StatementLinesResult> {
  // Tokenise every page before anything is sent, with one tokeniser so tokens are stable across pages.
  const tokeniser = new PhoneTokeniser(ctx.msisdn ?? ugMsisdn);
  const numbered = pages.map((p) => numberPageLines(tokeniser.tokenise(p)));
  const extractorVersion = `${STATEMENT_LINES_EXTRACTOR.id}@${STATEMENT_LINES_EXTRACTOR.version}`;

  const call = (chunk: readonly NumberedLine[], startAt: "first" | "retry") =>
    run<StatementPageOutput>(deps, {
      purpose: "statement_lines", promptId: STATEMENT_LINES_PROMPT, schema: StatementPage,
      user: wrapDocument(renderChunk(chunk), deps.randomBytes),
      businessId: ctx.businessId, sourceId: ctx.sourceId ?? null, job: ctx.job ?? null, extractorVersion, startAt,
    });

  const readPage = async (pageIndex: number, startAt: "first" | "retry"): Promise<PageResult> => {
    const chunks = chunkLines(numbered[pageIndex]!);
    if (chunks.length === 0) return { status: "ok", output: emptyPageOutput() }; // a blank page: nothing to send
    const queue = chunks.map((lines) => ({ lines, canSplit: true }));
    const outputs: StatementPageOutput[] = [];
    while (queue.length > 0) {
      const item = queue.shift()!;
      const r = await call(item.lines, startAt);
      if (r.outcome === "ok") {
        // A line number we didn't send means the model isn't copying this page: don't use it.
        const sent = new Set(item.lines.map((l) => l.lineNo));
        if (!r.data.lines.every((l) => sent.has(l.line_no))) return { status: "invalid_output", output: null };
        outputs.push(r.data);
        continue;
      }
      if (r.outcome === "truncated" && item.canSplit && item.lines.length > 1) {
        const [a, b] = splitChunk(item.lines);
        queue.unshift({ lines: a, canSplit: false }, { lines: b, canSplit: false });
        continue;
      }
      return { status: r.outcome === "refused" ? "refused" : r.outcome === "invalid" ? "invalid_output" : "unreadable", output: null };
    }
    return { status: "ok", output: mergeChunkOutputs(outputs) };
  };

  const result = await extractStatement({
    pageCount: pages.length, readPage, ctx, extractor: STATEMENT_LINES_EXTRACTOR, promptVersion: STATEMENT_LINES_PROMPT,
    allowedTokens: new Set(tokeniser.map.keys()),
  });
  return { ...result, phoneTokens: tokeniser.map };
}
