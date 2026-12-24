// B25 · Sizes and colours of the monthly report, copied from the approved Figma frames (page 18 Report PDF,
// section 218:541). In px on a 794 × 1123 sheet; `pt` turns them into PDF points. F01's tokens replace this later.
// Any change that moves or recolours something needs a new LAYOUT_VERSION, or old PDFs would be served as new ones.
export const LAYOUT_VERSION = "monthly@1";

/** 1 px on the frame = 0.75 pt on A4. */
export const pt = (px: number): number => px * 0.75;

export const PAGE = { width: 794, height: 1123, side: 64, top: 48, footerTop: 1026, gap: 24 } as const;
export const INNER = PAGE.width - 2 * PAGE.side; // 666

export const COLOUR = { ink: "#333231", muted: "#64615d", rule: "#cdc3b6" } as const;

export type Weight = "regular" | "medium" | "semibold";
export type TextStyle = { weight: Weight; size: number; line: number; spacing: number; colour: string;
  /** Every digit as wide as the next, for amounts (DESIGN.md: money uses `tnum`). Running text keeps its own digits. */
  tabular: boolean };
const style = (weight: Weight, size: number, line: number, colour: string, tracking = 0): TextStyle =>
  ({ weight, size, line, colour, spacing: size * tracking, tabular: false });
export const amounts = (s: TextStyle): TextStyle => ({ ...s, tabular: true });

export const STYLE = {
  month: style("medium", 28, 36, COLOUR.ink, -0.01),
  heading: style("medium", 18, 26, COLOUR.ink),
  leadLabel: style("regular", 16, 26, COLOUR.ink),
  lead: amounts(style("semibold", 36, 44, COLOUR.ink, -0.02)),
  body: style("regular", 14, 22, COLOUR.ink),
  bodyMuted: style("regular", 14, 22, COLOUR.muted),
  strong: style("semibold", 14, 20, COLOUR.ink),
  caption: style("regular", 13, 20, COLOUR.muted),
} as const;

export const ANSWER = { left: 314, gap: 32, box: 320, boxGap: 12, padX: 17, noticeY: 13, commentY: 17, commentGap: 8, radius: 4 } as const;
export const TABLE = {
  head: 25, row: 24, total: 28,
  profitColumn: 120, walletColumn: 104,
  /** More wallets than this continue in a second table, so a column never gets too narrow to read. */
  walletsPerTable: 4,
  notesGap: 8, noteGap: 4, titleGap: 8,
} as const;
