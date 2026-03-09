import { FigureParserOnnx } from "./figure_onnx.js";
import { FulltextParserOnnx } from "./fulltext_onnx.js";
import { FundingParserOnnx } from "./funding_onnx.js";
import { LayoutRegion, StructuredSpan } from "./types.js";
import { PdfLayoutDocument } from "./pdf_layout.js";
import { parseFulltextContent } from "./fulltext_assembly_pipeline.js";
import { mergeDocumentStatements } from "./statement_pipeline.js";

export async function resolveDocumentOutputContent(input: {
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
}): Promise<{
  fulltextResult: Awaited<ReturnType<typeof parseFulltextContent>>["fulltextResult"];
  assembledFulltext: Awaited<ReturnType<typeof parseFulltextContent>>["assembledFulltext"];
  mergedStatements: ReturnType<typeof mergeDocumentStatements>;
}> {
  const {
    needsBody,
    fulltextParser,
    bboxLayout,
    layoutRegions,
    segmentationSpans,
    sections,
    heuristicBody,
    figureParser,
    tableParser,
    fundingParser,
    headerAvailability,
    headerConflict,
    headerContribution,
    headerFundingNote,
  } = input;

  const { fulltextResult, assembledFulltext } = await parseFulltextContent({
    needsBody,
    fulltextParser,
    bboxLayout,
    layoutRegions,
    segmentationSpans,
    sections,
    heuristicBody,
    figureParser,
    tableParser,
    fundingParser,
  });

  const mergedStatements = mergeDocumentStatements({
    headerAvailability,
    headerConflict,
    headerContribution,
    headerFundingNote,
    segmentationSpans,
    sections,
    fulltextSpans: fulltextResult?.spans,
  });

  return {
    fulltextResult,
    assembledFulltext,
    mergedStatements,
  };
}
