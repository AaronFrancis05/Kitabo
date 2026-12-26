// B25 · Draws a stored report as an A4 PDF, from the approved Figma frames (page 18 Report PDF). Every word comes
// from words.ts and every size from layout.ts. Works in the frames' px and turns them into points at the last moment.
// Tagged, with real text, so a screen reader can read it and a lender can search it. The same report drawn twice
// gives the same page: the only date in it is the row's own.
import { businessDate } from "@kitabo/domain";
import PDFDocument from "pdfkit";
import type { ReportFigures } from "./figures.ts";
import { FONT_DATA } from "./fonts.generated.ts";
import { amounts, ANSWER, COLOUR, INNER, PAGE, pt, STYLE, TABLE, type TextStyle, type Weight } from "./layout.ts";
import { reportWords, type ReportWords, type TableRow } from "./words.ts";

const TIME_ZONE = "Africa/Kampala";
const figures = (s: TextStyle) => (s.tabular ? { features: ["tnum", "lnum"] as PDFKit.Mixins.OpenTypeFeatures[] } : {});
/** Literata's digits, letters and punctuation are in `latin`; these are only in `latin-ext` (ŋ, Ŋ, ā …). */
const EXTENDED = /[\u0100-\u02ff\u1e00-\u1eff]/;

type Doc = PDFKit.PDFDocument;
type Align = "left" | "right";
type Run = { font: string; text: string };

function runs(text: string, weight: Weight): Run[] {
  const out: Run[] = [];
  for (const ch of text) {
    const font = EXTENDED.test(ch) ? `${weight}Ext` : weight;
    const last = out.at(-1);
    if (last?.font === font) last.text += ch;
    else out.push({ font, text: ch });
  }
  return out;
}

/** Text in the frames' px. PDFKit lays out one font at a time, so lines are broken and placed here. */
class Pen {
  readonly doc: Doc;
  constructor(doc: Doc) { this.doc = doc; }

  width(text: string, s: TextStyle, size = s.size): number {
    const scale = size / s.size;
    let w = 0;
    for (const r of runs(text, s.weight)) {
      this.doc.font(r.font).fontSize(pt(size));
      w += this.doc.widthOfString(r.text, { ...figures(s), characterSpacing: pt(s.spacing * scale) }) / 0.75;
    }
    return w;
  }

  /** Wraps at spaces, and inside a word only when the word alone is too wide. Nothing is ever cut. */
  wrap(text: string, s: TextStyle, width: number): string[] {
    const lines: string[] = [];
    let line = "";
    for (const word of text.split(" ")) {
      const next = line === "" ? word : `${line} ${word}`;
      if (this.width(next, s) <= width) { line = next; continue; }
      if (line !== "") lines.push(line);
      line = "";
      for (const ch of word) {
        if (line !== "" && this.width(line + ch, s) > width) { lines.push(line); line = ch; } else line += ch;
      }
    }
    return [...lines, line];
  }

  /** One line in a box of `width`, its baseline where the frame has it. Smaller letters if it would not fit. */
  line(text: string, s: TextStyle, x: number, y: number, width: number, align: Align = "left"): void {
    const natural = this.width(text, s);
    const size = natural > width ? s.size * (width / natural) : s.size;
    let at = align === "right" ? x + width - this.width(text, s, size) : x;
    for (const r of runs(text, s.weight)) {
      this.doc.font(r.font).fontSize(pt(size)).fillColor(s.colour);
      // A CSS line box: the letters' own height, centred in the line height.
      const font = (this.doc as unknown as { _font: { ascender: number; descender: number } })._font;
      const [up, down] = [(font.ascender / 1000) * size, (-font.descender / 1000) * size];
      const baseline = y + (s.line - (up + down)) / 2 + up;
      const spacing = pt(s.spacing * (size / s.size));
      this.doc.text(r.text, pt(at), pt(baseline), { lineBreak: false, baseline: "alphabetic", ...figures(s), characterSpacing: spacing });
      at += this.doc.widthOfString(r.text, { ...figures(s), characterSpacing: spacing }) / 0.75;
    }
  }

  /** A paragraph; returns its height. */
  block(lines: string[], s: TextStyle, x: number, y: number, width: number, align: Align = "left"): number {
    lines.forEach((l, i) => this.line(l, s, x, y + i * s.line, width, align));
    return lines.length * s.line;
  }

  rule(y: number, colour: string): void {
    this.doc.rect(pt(PAGE.side), pt(y), pt(INNER), pt(1)).fill(colour);
  }
}

type Structure = PDFKit.PDFStructureElement;
/** A part of the page with a known height, so a page break can be decided before anything is drawn. */
type Part = { height: number; draw(y: number, parent: Structure): void };
type Section = { title: string; parts: Part[] };

export async function renderReport(report: ReportFigures, made: Date): Promise<Uint8Array> {
  const words = reportWords(report, businessDate(made, TIME_ZONE));
  const doc = new PDFDocument({
    size: [pt(PAGE.width), pt(PAGE.height)], margin: 0, autoFirstPage: false, bufferPages: true,
    pdfVersion: "1.7", tagged: true, lang: "en", displayTitle: true,
    info: { Title: `${words.shop}, ${words.title}`, Author: "Kitabo", Creator: "Kitabo", Producer: "Kitabo", CreationDate: made, ModDate: made },
  });
  const parts: Buffer[] = [];
  const done = new Promise<void>((resolve, reject) => {
    doc.on("data", (b: Buffer) => parts.push(b));
    doc.on("end", () => resolve());
    doc.on("error", reject);
  });
  for (const [name, data] of Object.entries(FONT_DATA)) doc.registerFont(name, Buffer.from(data, "base64"));

  const pen = new Pen(doc);
  const root = doc.struct("Document");
  doc.addStructure(root);
  const tag = (parent: Structure, type: string, draw: () => void) => parent.add(doc.struct(type, {}, [draw]));
  /** Lines and boxes mean nothing to a screen reader. */
  const decor = (draw: () => void) => { doc.markContent("Artifact", { type: "Layout" }); draw(); doc.endMarkedContent(); };

  let y = 0;
  const sheet = (first: boolean) => {
    doc.addPage();
    y = PAGE.top + top(pen, words, first, root, tag, decor) + PAGE.gap;
  };
  sheet(true);
  y += month(pen, words, y, root, tag) + PAGE.gap;
  y += answer(pen, words, y, root, tag, decor) + PAGE.gap;

  const sections = [
    { title: words.profit.title, parts: profitParts(pen, words.profit, tag, decor) },
    { title: words.wallets.title, parts: walletParts(pen, words.wallets, tag, decor) },
    ...(words.sources.rows.length > 0 ? [{ title: words.sources.title, parts: [sourcesPart(pen, words.sources.rows, tag, decor)] }] : []),
  ] satisfies Section[];
  const head = STYLE.heading.line + TABLE.titleGap;
  for (const { title, parts: body } of sections) {
    // A section moves whole to the next sheet, which repeats the shop and the month. Only one that is taller than
    // a sheet is split, between its parts.
    const height = head + body.reduce((h, p) => h + p.height, 0) + TABLE.titleGap * (body.length - 1);
    if (y + height > PAGE.footerTop) sheet(false);
    tag(root, "H2", () => pen.line(title, STYLE.heading, PAGE.side, y, INNER));
    y += head;
    body.forEach((p, i) => {
      if (i > 0 && y + p.height > PAGE.footerTop) sheet(false);
      p.draw(y, root);
      y += p.height + (i === body.length - 1 ? PAGE.gap : TABLE.titleGap);
    });
  }

  const pages = doc.bufferedPageRange().count;
  for (let i = 0; i < pages; i++) {
    doc.switchToPage(i);
    footer(pen, words, `Page ${i + 1} of ${pages}`, i === 0 ? (draw) => tag(root, "P", draw) : (draw) => decor(draw), decor);
  }
  root.end();
  doc.end();
  await done;
  return new Uint8Array(Buffer.concat(parts));
}

type Tag = (parent: Structure, type: string, draw: () => void) => void;
type Decor = (draw: () => void) => void;

/** The shop beside "Kitabo"; on later sheets, beside the month. Returns its height. */
function top(pen: Pen, w: ReportWords, first: boolean, root: Structure, tag: Tag, decor: Decor): number {
  const s = STYLE.heading, right = first ? "Kitabo" : w.title;
  const rightWidth = pen.width(right, s) + 1;
  const left = INNER - rightWidth - 16;
  const lines = pen.wrap(w.shop, s, left);
  const draw = (put: (d: () => void) => void) => {
    put(() => pen.block(lines, s, PAGE.side, PAGE.top, left));
    put(() => pen.line(right, s, PAGE.side + INNER - rightWidth, PAGE.top, rightWidth, "right"));
  };
  draw(first ? (d) => tag(root, "P", d) : decor); // a repeat isn't read out twice
  const height = lines.length * s.line + 9;
  decor(() => pen.rule(PAGE.top + height - 1, COLOUR.ink));
  return height;
}

function month(pen: Pen, w: ReportWords, y: number, root: Structure, tag: Tag): number {
  const dates = Math.max(pen.width(w.range, STYLE.bodyMuted), pen.width(w.made, STYLE.bodyMuted)) + 1;
  const x = PAGE.side + INNER - dates;
  tag(root, "H1", () => pen.line(w.title, STYLE.month, PAGE.side, y, INNER - dates - 32));
  tag(root, "P", () => pen.line(w.range, STYLE.bodyMuted, x, y, dates, "right"));
  tag(root, "P", () => pen.line(w.made, STYLE.bodyMuted, x, y + 22, dates, "right"));
  return 44;
}

/** What the shop earned, and beside it what to read first: missing cash sales, items waiting, the comment. */
function answer(pen: Pen, w: ReportWords, y: number, root: Structure, tag: Tag, decor: Decor): number {
  const { doc } = pen;
  tag(root, "P", () => pen.line(w.lead_label, STYLE.leadLabel, PAGE.side, y, ANSWER.left));
  tag(root, "P", () => pen.line(w.lead, STYLE.lead, PAGE.side, y + 26, ANSWER.left));
  let left = 70;
  if (w.all_answered !== null) {
    const at = y + 86;
    decor(() => {
      doc.save().translate(pt(PAGE.side + 2.5), pt(at + 7.5)).lineWidth(pt(1.5)).lineCap("round").lineJoin("round").strokeColor(COLOUR.ink)
        .moveTo(0, pt(4)).lineTo(pt(4), pt(8)).lineTo(pt(11.5), 0).stroke().restore();
    });
    tag(root, "P", () => pen.line(w.all_answered!, STYLE.body, PAGE.side + 20, at, ANSWER.left - 20));
    left = 108;
  }

  const x = PAGE.side + ANSWER.left + ANSWER.gap, inner = ANSWER.box - 2 * ANSWER.padX;
  let at = y;
  const box = (lines: Array<{ text: string[]; style: TextStyle; gap: number }>, pad: number, colour: string) => {
    const height = 2 * pad + lines.reduce((h, l) => h + l.gap + l.text.length * l.style.line, 0);
    decor(() => doc.roundedRect(pt(x + 0.5), pt(at + 0.5), pt(ANSWER.box - 1), pt(height - 1), pt(ANSWER.radius)).lineWidth(pt(1)).strokeColor(colour).stroke());
    let line = at + pad;
    for (const l of lines) {
      line += l.gap;
      tag(root, "P", () => pen.block(l.text, l.style, x + ANSWER.padX, line, inner));
      line += l.text.length * l.style.line;
    }
    at += height + ANSWER.boxGap;
  };
  const part = (text: string, style: TextStyle, gap = 0) => ({ text: pen.wrap(text, style, inner), style, gap });
  if (w.note !== null) box([part(w.note, STYLE.strong)], ANSWER.noticeY, COLOUR.ink);
  if (w.waiting !== null) box([part(w.waiting[0], STYLE.strong), part(w.waiting[1], STYLE.body)], ANSWER.noticeY, COLOUR.ink);
  if (w.comment !== null) box([part(w.comment.text, STYLE.body), part(w.comment.label, STYLE.caption, ANSWER.commentGap)], ANSWER.commentY, COLOUR.rule);
  return Math.max(left, at === y ? 0 : at - ANSWER.boxGap - y);
}

/** The tallest a part may be, so that it always fits on a sheet of its own under a heading. */
const TALLEST = 780;

/** The profit is one table. Only a shop with dozens of its own cost categories gets a second one. */
function profitParts(pen: Pen, p: ReportWords["profit"], tag: Tag, decor: Decor): Part[] {
  const labelWidth = INNER - TABLE.profitColumn * (p.head.length - 1) - 8;
  const chunks: TableRow[][] = [[]];
  let height = 0;
  for (const row of p.rows) {
    const h = TABLE.total + (pen.wrap(row.cells[0]!, STYLE.strong, labelWidth).length - 1) * STYLE.body.line;
    if (height + h > TALLEST) { chunks.push([]); height = 0; }
    chunks.at(-1)!.push(row);
    height += h;
  }
  return chunks.map((rows) => tablePart(pen, p.head, rows, TABLE.profitColumn, "profit", tag, decor));
}

type RowBox = { row: TableRow; label: string[]; height: number; textY: number; above: string | null; below: string | null };

/** `profit`: lines set the income apart from the costs. `wallets`: only the last line is a total. */
function tablePart(pen: Pen, head: string[], rows: TableRow[], column: number, kind: "profit" | "wallets", tag: Tag, decor: Decor): Part {
  const { doc } = pen;
  const labelWidth = INNER - column * (head.length - 1);
  const firstCost = rows.findIndex((r) => r.kind === "line" && r.cells[0] !== "Sales" && r.cells[0] !== "Other income");
  const firstTotal = rows.findIndex((r) => r.kind === "total");
  const incomeEnd = kind === "profit" ? (firstCost === -1 ? firstTotal : firstCost) - 1 : -1;
  const boxes = rows.map((row, i): RowBox => {
    const style = row.kind === "total" ? STYLE.strong : STYLE.body;
    const label = pen.wrap(row.cells[0]!, style, labelWidth - 8);
    const extra = (label.length - 1) * style.line;
    if (row.kind === "total") return { row, label, height: TABLE.total + extra, textY: 4, above: i === firstTotal ? COLOUR.ink : COLOUR.rule, below: null };
    // The first cost has space above it, and the last line before a rule has space below.
    const beforeRule = i === incomeEnd || i === firstTotal - 1;
    const first = kind === "profit" && i === firstCost;
    const height = first && beforeRule ? 30 : first ? 26 : i === incomeEnd ? 27 : beforeRule ? 26 : TABLE.row;
    return { row, label, height: height + extra, textY: first ? 4 : beforeRule ? 0 : 1, above: null, below: i === incomeEnd ? COLOUR.rule : null };
  });
  const cellX = (i: number) => PAGE.side + labelWidth + (i - 1) * column;

  return {
    height: TABLE.head + boxes.reduce((h, b) => h + b.height, 0),
    draw(y, parent) {
      const table = doc.struct("Table");
      parent.add(table);
      const header = doc.struct("TR");
      table.add(header);
      head.forEach((h, i) => tag(header, "TH", () => (i === 0
        ? pen.line(h, STYLE.caption, PAGE.side, y, labelWidth)
        : pen.line(h, STYLE.caption, cellX(i) + 8, y, column - 8, "right"))));
      decor(() => pen.rule(y + TABLE.head - 1, COLOUR.rule));
      let at = y + TABLE.head;
      for (const b of boxes) {
        const top = at, total = b.row.kind === "total";
        if (b.above) decor(() => pen.rule(top, b.above!));
        const tr = doc.struct("TR");
        table.add(tr);
        tag(tr, "TH", () => pen.block(b.label, total ? STYLE.strong : STYLE.body, PAGE.side, top + b.textY, labelWidth - 8));
        b.row.cells.slice(1).forEach((cell, i) => {
          // This month's column in the profit, and all wallets together, are the ones to read first.
          const quiet = /^Not /.test(cell) || cell === "0";
          const style = quiet ? STYLE.bodyMuted : total || i === 0 ? STYLE.strong : STYLE.body;
          // The two styles have different line heights; the frames centre both in the row.
          const shift = (total ? STYLE.strong.line : STYLE.body.line) / 2 - style.line / 2;
          tag(tr, "TD", () => pen.line(cell, amounts(style), cellX(i + 1) + 8, top + b.textY + shift, column - 8, "right"));
        });
        at += b.height;
        const bottom = at;
        if (b.below) decor(() => pen.rule(bottom - 1, b.below!));
        tr.end();
      }
      table.end();
    },
  };
}

/** One table, or more when the shop has many wallets; then the notes under them. */
function walletParts(pen: Pen, w: ReportWords["wallets"], tag: Tag, decor: Decor): Part[] {
  const parts: Part[] = [];
  const per = TABLE.walletsPerTable + 1; // "All wallets" stands in the first table only
  for (let from = 1; from < w.head.length; from += per) {
    const pick = (cells: string[]) => [cells[0]!, ...cells.slice(from, from + per)];
    parts.push(tablePart(pen, pick(w.head), w.rows.map((r) => ({ ...r, cells: pick(r.cells) })), TABLE.walletColumn, "wallets", tag, decor));
  }
  if (w.notes.length > 0) {
    const notes = w.notes.map((n) => pen.wrap(n, STYLE.caption, INNER));
    parts.push({
      height: notes.reduce((h, n) => h + n.length * STYLE.caption.line, 0) + TABLE.noteGap * (notes.length - 1),
      draw(y, parent) {
        let at = y;
        for (const n of notes) {
          const top = at;
          tag(parent, "P", () => pen.block(n, STYLE.caption, PAGE.side, top, INNER));
          at += n.length * STYLE.caption.line + TABLE.noteGap;
        }
      },
    });
  }
  return parts;
}

function sourcesPart(pen: Pen, rows: ReportWords["sources"]["rows"], tag: Tag, decor: Decor): Part {
  const { doc } = pen;
  const column = TABLE.walletColumn;
  return {
    height: 5 + rows.length * TABLE.row,
    draw(y, parent) {
      decor(() => pen.rule(y, COLOUR.rule));
      const table = doc.struct("Table");
      parent.add(table);
      rows.forEach(([label, amount], i) => {
        const top = y + 5 + i * TABLE.row;
        const tr = doc.struct("TR");
        table.add(tr);
        tag(tr, "TH", () => pen.line(label, STYLE.body, PAGE.side, top + 1, INNER - column));
        tag(tr, "TD", () => pen.line(amount, amounts(STYLE.strong), PAGE.side + INNER - column, top + 2, column, "right"));
        tr.end();
      });
      table.end();
    },
  };
}

function footer(pen: Pen, w: ReportWords, page: string, put: (draw: () => void) => void, decor: Decor): void {
  decor(() => pen.rule(PAGE.footerTop, COLOUR.rule));
  const y = PAGE.footerTop + 9, width = 80;
  put(() => pen.line(w.footer[0], STYLE.caption, PAGE.side, y, INNER - width));
  put(() => pen.line(w.footer[1], STYLE.caption, PAGE.side, y + 20, INNER - width));
  put(() => pen.line(page, STYLE.caption, PAGE.side + INNER - width, y + 20, width, "right"));
}
