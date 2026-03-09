import { ParsedPdfSections } from "./types.js";
import { LayoutRegion } from "./types.js";
import type { OnnxPipelineDependencies, ParseTarget, PdfTextBundleLike } from "./document_pipeline.js";
import { runDocumentStages } from "./document_stage_execution_pipeline.js";

export async function executeDocumentStages(input: {
  textBundle: PdfTextBundleLike;
  layoutRegions: LayoutRegion[];
  target: ParseTarget;
  dependencies: OnnxPipelineDependencies;
}): Promise<ParsedPdfSections | null> {
  return runDocumentStages(input);
}
