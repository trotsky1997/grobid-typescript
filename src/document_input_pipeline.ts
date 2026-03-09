import { buildLayoutDocument } from "./layout_document.js";
import { extractHeaderWindow, normalizePlainLines } from "./document_structure_pipeline.js";
import { parsePdfHeuristically } from "./heuristic_parser.js";
import { parsePdftotextBboxLayout, PdfLayoutDocument } from "./pdf_layout.js";
import { ParsedPdfSections } from "./types.js";

export interface PreparedDocumentInputs {
  normalizedLines: string[];
  heuristicParsed: ParsedPdfSections;
  headerSource: string;
  bboxLayout: PdfLayoutDocument | null;
  normalizedLayout: ReturnType<typeof buildLayoutDocument> | null;
}

export function prepareDocumentInputs(input: {
  plainText: string;
  layoutText: string;
  bboxLayoutHtml?: string;
  layoutDocument?: PdfLayoutDocument;
}): PreparedDocumentInputs {
  const { plainText, layoutText, bboxLayoutHtml, layoutDocument } = input;
  const normalizedLines = normalizePlainLines(plainText);
  const heuristicParsed = parsePdfHeuristically(plainText, -1, -1);
  const headerSource = extractHeaderWindow(layoutText || plainText);
  const bboxLayout =
    layoutDocument ??
    (bboxLayoutHtml ? parsePdftotextBboxLayout(bboxLayoutHtml) : null);
  const normalizedLayout = bboxLayout && bboxLayout.pages.length > 0 ? buildLayoutDocument(bboxLayout) : null;

  return {
    normalizedLines,
    heuristicParsed,
    headerSource,
    bboxLayout,
    normalizedLayout,
  };
}
