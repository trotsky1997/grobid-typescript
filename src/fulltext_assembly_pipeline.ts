import { buildLayoutDocument } from "./layout_document.js";
import * as fulltextPipeline from "./fulltext_pipeline.js";
import { FigureParserOnnx } from "./figure_onnx.js";
import { FulltextParserOnnx } from "./fulltext_onnx.js";
import { FundingParserOnnx } from "./funding_onnx.js";
import { PdfLayoutDocument } from "./pdf_layout.js";
import { LayoutRegion, StructuredSpan } from "./types.js";

export async function parseFulltextContent(input: {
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
}): Promise<{
  fulltextResult: Awaited<ReturnType<FulltextParserOnnx["parseLayoutDetailed"]>> | undefined;
  assembledFulltext: Awaited<ReturnType<typeof fulltextPipeline.assembleFulltextContent>>;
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
  } = input;

  const fulltextResult =
    fulltextParser && bboxLayout && bboxLayout.pages.length > 0
      ? await fulltextParser.parseLayoutDetailed(
          bboxLayout,
          fulltextPipeline.selectSectionSpans(segmentationSpans, ["body", "availability", "acknowledgement", "contribution", "funding"]),
        )
      : undefined;

  const normalizedLayout = bboxLayout && bboxLayout.pages.length > 0 ? buildLayoutDocument(bboxLayout) : null;
  const detectorBody =
    layoutRegions.length > 0 && bboxLayout ? fulltextPipeline.extractBodyFromDetectorRegions(bboxLayout, layoutRegions) : undefined;

  const assembledFulltext = await fulltextPipeline.assembleFulltextContent({
    needsBody,
    fulltextResult,
    segmentationSpans,
    sections,
    heuristicBody,
    detectorBody,
    layoutBody: normalizedLayout ? fulltextPipeline.extractBodyFromLayoutDocument(bboxLayout!) : undefined,
    figureParser,
    tableParser,
    fundingParser,
  });

  return { fulltextResult, assembledFulltext };
}
