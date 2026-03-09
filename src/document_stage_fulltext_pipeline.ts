import { LayoutRegion } from "./types.js";
import { resolveDocumentFulltext } from "./document_fulltext_resolution_pipeline.js";
import { needsBodyForTarget } from "./document_target_pipeline.js";
import type { OnnxPipelineDependencies, ParseTarget } from "./document_pipeline.js";

export async function executeDocumentFulltextStage(input: {
  target: ParseTarget;
  context: any;
  layoutRegions: LayoutRegion[];
  headerMetadata: {
    availability?: string;
    conflict?: string;
    contribution?: string;
    fundingNote?: string;
  };
  dependencies: Pick<
    OnnxPipelineDependencies,
    "fulltextParser" | "figureParser" | "tableParser" | "fundingParser"
  >;
}) {
  const {
    target,
    context,
    layoutRegions,
    headerMetadata,
    dependencies: { fulltextParser, figureParser, tableParser, fundingParser },
  } = input;
  return resolveDocumentFulltext({
    needsBody: needsBodyForTarget(target),
    fulltextParser,
    bboxLayout: context.bboxLayout,
    layoutRegions,
    segmentationSpans: context.segmentationResult.spans,
    sections: context.segmentationResult.sections,
    heuristicBody: context.heuristicParsed.body,
    figureParser,
    tableParser,
    fundingParser,
    headerAvailability: headerMetadata.availability,
    headerConflict: headerMetadata.conflict,
    headerContribution: headerMetadata.contribution,
    headerFundingNote: headerMetadata.fundingNote,
  });
}
