import { resolveDocumentOutputContent } from "./document_output_pipeline.js";
import { FigureParserOnnx } from "./figure_onnx.js";
import { FulltextParserOnnx } from "./fulltext_onnx.js";
import { FundingParserOnnx } from "./funding_onnx.js";
import { LayoutRegion, StructuredSpan } from "./types.js";
import { PdfLayoutDocument } from "./pdf_layout.js";

export async function resolveDocumentFulltext(input: {
  needsBody: boolean;
  fulltextParser: FulltextParserOnnx | null;
  bboxLayout: PdfLayoutDocument | null;
  layoutRegions: LayoutRegion[];
  segmentationSpans: StructuredSpan[];
  sections: Record<string, string[]>;
  heuristicBody: string;
  figureParser: FigureParserOnnx | null;
  tableParser: FigureParserOnnx | null;
  fundingParser: FundingParserOnnx | null;
  headerAvailability?: string;
  headerConflict?: string;
  headerContribution?: string;
  headerFundingNote?: string;
}) {
  return resolveDocumentOutputContent(input);
}

