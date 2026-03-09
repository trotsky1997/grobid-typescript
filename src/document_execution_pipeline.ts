import { ParsedPdfSections } from "./types.js";
import { LayoutRegion } from "./types.js";
import type { OnnxPipelineDependencies, ParseTarget, PdfTextBundleLike } from "./document_pipeline.js";
import { executeDocumentStages } from "./document_stage_pipeline.js";

export async function executeDocumentPipeline(input: {
  textBundle: PdfTextBundleLike;
  layoutRegions: LayoutRegion[];
  target: ParseTarget;
  dependencies: OnnxPipelineDependencies;
}): Promise<ParsedPdfSections | null> {
  return executeDocumentStages(input);
}
