import { parsePdfHeuristically } from "./heuristic_parser.js";
import { ParsedPdfSections, PdfInput } from "./types.js";
import { PdfTextBundle } from "./pdf_io_pipeline.js";

export interface PdfMaterializationLike {
  pdfPath: string;
  cleanup: () => Promise<void>;
}

export async function parsePdfEntryPipeline(input: {
  source: PdfInput;
  start: number;
  end: number;
  target: "header" | "references" | "fulltext";
  materializePdfInput: (input: PdfInput) => Promise<PdfMaterializationLike>;
  extractPdfTexts: (pdfPath: string, start: number, end: number) => Promise<PdfTextBundle>;
  parsePdfWithOnnx: (
    textBundle: PdfTextBundle,
    pdfPath: string,
    start: number,
    end: number,
    target: "header" | "references" | "fulltext",
  ) => Promise<ParsedPdfSections | null>;
}): Promise<ParsedPdfSections> {
  const { source, start, end, target, materializePdfInput, extractPdfTexts, parsePdfWithOnnx } = input;
  const materialized = await materializePdfInput(source);
  try {
    const textBundle = await extractPdfTexts(materialized.pdfPath, start, end);
    const onnxParsed = await parsePdfWithOnnx(textBundle, materialized.pdfPath, start, end, target);
    if (onnxParsed) {
      return onnxParsed;
    }
    return parsePdfHeuristically(textBundle.plainText, start, end);
  } finally {
    await materialized.cleanup();
  }
}
