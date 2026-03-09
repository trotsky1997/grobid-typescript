import { CitationParserOnnx } from "./citation_onnx.js";
import { buildLayoutDocument } from "./layout_document.js";
import { PatentCitationParserOnnx } from "./patent_citation_onnx.js";
import { PdfLayoutDocument } from "./pdf_layout.js";
import { ReferenceSegmenterOnnx } from "./reference_segmenter_onnx.js";
import { resolveStructuredReferences, ResolvedReferences } from "./reference_resolution_pipeline.js";
import { resolveReferenceCandidates } from "./reference_pipeline.js";
import { LayoutRegion, StructuredSpan } from "./types.js";

export async function resolveDocumentReferences(input: {
  needsReferences: boolean;
  segmentationSpans: StructuredSpan[];
  sections: Record<string, string[]>;
  bboxLayout: PdfLayoutDocument | null;
  normalizedLayout: ReturnType<typeof buildLayoutDocument> | null;
  layoutRegions: LayoutRegion[];
  layoutText: string;
  normalizedLines: string[];
  referenceSegmenter: ReferenceSegmenterOnnx | null;
  citationParser: CitationParserOnnx | null;
  patentCitationParser: PatentCitationParserOnnx | null;
}): Promise<ResolvedReferences> {
  const {
    needsReferences,
    segmentationSpans,
    sections,
    bboxLayout,
    normalizedLayout,
    layoutRegions,
    layoutText,
    normalizedLines,
    referenceSegmenter,
    citationParser,
    patentCitationParser,
  } = input;

  const candidates = resolveReferenceCandidates({
    needsReferences,
    segmentationSpans,
    sections,
    bboxLayout,
    normalizedLayout,
    layoutRegions,
    layoutText,
    normalizedLines,
  });

  return resolveStructuredReferences({
    referenceSegmenter,
    citationParser,
    patentCitationParser,
    needsReferences,
    candidates: candidates.referenceCandidates,
    plainReferencesText: candidates.plainReferencesText,
    fallbackText: candidates.referencesText,
  });
}
