import { ParsedPdfSections } from "./types.js";
import { LayoutRegion } from "./types.js";
import type { OnnxPipelineDependencies, ParseTarget, PdfTextBundleLike } from "./document_pipeline.js";
import { executeDocumentPipeline } from "./document_execution_pipeline.js";

export async function executeDocumentGraph(input: {
  textBundle: PdfTextBundleLike;
  layoutRegions: LayoutRegion[];
  target: ParseTarget;
  dependencies: OnnxPipelineDependencies;
}): Promise<ParsedPdfSections | null> {
  return executeDocumentPipeline(input);
}
