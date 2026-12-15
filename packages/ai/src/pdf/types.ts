// Positioned text from a PDF page (B11). Types only, so parsers can use them without loading pdfjs.

export interface PdfTextItem {
  /** Left edge, in PDF points from the page's left. */
  x: number;
  /** Baseline, in PDF points from the page's top (so y grows down the page). */
  y: number;
  w: number;
  str: string;
}

export interface PdfTextPage {
  /** 1-based. */
  page: number;
  width: number;
  height: number;
  /** Fewer than SCANNED_MIN_CHARS non-space characters: no usable text layer (aip §4.2). */
  scanned: boolean;
  items: PdfTextItem[];
}
