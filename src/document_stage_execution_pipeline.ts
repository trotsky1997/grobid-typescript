import { ParsedPdfSections } from "./types.js";
import { LayoutRegion } from "./types.js";
import { hasExecutableOnnxDependencies } from "./document_dependency_guard_pipeline.js";
import type { OnnxPipelineDependencies, ParseTarget, PdfTextBundleLike } from "./document_pipeline.js";
import { executeDocumentStageSteps } from "./document_stage_step_pipeline.js";

export async function runDocumentStages(input: {
  textBundle: PdfTextBundleLike;
  layoutRegions: LayoutRegion[];
  target: ParseTarget;
  dependencies: OnnxPipelineDependencies;
}): Promise<ParsedPdfSections | null> {
  if (!hasExecutableOnnxDependencies(input.dependencies)) {
    return null;
  }
  return executeDocumentStageSteps(input);
}
