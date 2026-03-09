import { LayoutRegion } from "./types.js";
import { PdfLayoutDocument } from "./pdf_layout.js";
import { resolveDocumentReferencesForPipeline } from "./document_reference_resolution_pipeline.js";
import { needsReferencesForTarget } from "./document_target_pipeline.js";
import type { OnnxPipelineDependencies, ParseTarget } from "./document_pipeline.js";

export async function executeDocumentReferenceStage(input: {
  target: ParseTarget;
  segmentationSpans: any;
  sections: any;
  bboxLayout: PdfLayoutDocument | null;
  layoutRegions: LayoutRegion[];
  layoutText: string;
  normalizedLines: string[];
  dependencies: Pick<OnnxPipelineDependencies, "referenceSegmenter" | "citationParser" | "patentCitationParser">;
}) {
  const {
    target,
    segmentationSpans,
    sections,
    bboxLayout,
    layoutRegions,
    layoutText,
    normalizedLines,
    dependencies: { referenceSegmenter, citationParser, patentCitationParser },
  } = input;
  return resolveDocumentReferencesForPipeline({
    needsReferences: needsReferencesForTarget(target),
    segmentationSpans,
    sections,
    bboxLayout,
    layoutRegions,
    layoutText,
    normalizedLines,
    referenceSegmenter,
    citationParser,
    patentCitationParser,
  });
}
