import { CitationParserOnnx } from "./citation_onnx.js";
import { buildLayoutDocument } from "./layout_document.js";
import { PatentCitationParserOnnx } from "./patent_citation_onnx.js";
import { PdfLayoutDocument } from "./pdf_layout.js";
import { ReferenceSegmenterOnnx } from "./reference_segmenter_onnx.js";
import {
  buildReferenceTextCandidates,
  extractReferencesFromBboxLayout,
  extractReferencesFromDetectorRegions,
  extractReferencesFromLayoutDocument,
  extractReferencesFromLayoutText,
  extractReferencesTextFromPlain,
  isTrustedReferenceSectionCandidate,
  selectSectionCandidateFromSpans,
  selectSectionText,
} from "./reference_candidate_pipeline.js";
import { ResolvedReferences } from "./reference_resolution_pipeline.js";
import { LayoutRegion, SequenceItemOrigin, StructuredSpan } from "./types.js";
export { resolveDocumentReferences } from "./reference_document_pipeline.js";

export interface ResolvedReferenceCandidates {
  referencesText: string | undefined;
  referenceCandidates: Array<{ text: string; lineOrigins?: SequenceItemOrigin[] }>;
  plainReferencesText: string | undefined;
}

export function resolveReferenceCandidates(input: {
  needsReferences: boolean;
  segmentationSpans: StructuredSpan[];
  sections: Record<string, string[]>;
  bboxLayout: PdfLayoutDocument | null;
  normalizedLayout: ReturnType<typeof buildLayoutDocument> | null;
  layoutRegions: LayoutRegion[];
  layoutText: string;
  normalizedLines: string[];
}): ResolvedReferenceCandidates {
  const {
    needsReferences,
    segmentationSpans,
    sections,
    bboxLayout,
    normalizedLayout,
    layoutRegions,
    layoutText,
    normalizedLines,
  } = input;
  if (!needsReferences) {
    return { referencesText: undefined, referenceCandidates: [], plainReferencesText: undefined };
  }

  const rawSectionReferenceCandidate = selectSectionCandidateFromSpans(segmentationSpans, ["references"]);
  const sectionReferenceCandidate = isTrustedReferenceSectionCandidate(
    rawSectionReferenceCandidate,
    bboxLayout?.pages.length ?? 0,
  )
    ? rawSectionReferenceCandidate
    : undefined;
  const sectionReferencesText = sectionReferenceCandidate?.text ?? selectSectionText(sections, ["references"]);
  const layoutAwareReferencesText = normalizedLayout ? extractReferencesFromLayoutDocument(bboxLayout!) : undefined;
  const detectorReferencesText =
    layoutRegions.length > 0 && bboxLayout ? extractReferencesFromDetectorRegions(bboxLayout, layoutRegions) : undefined;
  const bboxReferencesText = bboxLayout ? extractReferencesFromBboxLayout(bboxLayout) : undefined;
  const layoutTextReferencesText = extractReferencesFromLayoutText(layoutText);
  const plainReferencesText = extractReferencesTextFromPlain(normalizedLines);

  const prioritizedCandidates = buildReferenceTextCandidates(
    sectionReferencesText,
    detectorReferencesText,
    layoutAwareReferencesText,
    bboxReferencesText,
    layoutTextReferencesText,
    plainReferencesText,
    sectionReferenceCandidate,
  );

  return {
    referencesText: prioritizedCandidates[0]?.text,
    referenceCandidates: prioritizedCandidates.map(({ text, lineOrigins }) => ({ text, lineOrigins })),
    plainReferencesText,
  };
}
