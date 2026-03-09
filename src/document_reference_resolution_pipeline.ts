import * as referencePipeline from "./reference_pipeline.js";
import { CitationParserOnnx } from "./citation_onnx.js";
import { PatentCitationParserOnnx } from "./patent_citation_onnx.js";
import { ReferenceSegmenterOnnx } from "./reference_segmenter_onnx.js";
import { LayoutRegion, StructuredSpan } from "./types.js";
import { PdfLayoutDocument } from "./pdf_layout.js";
import { buildLayoutDocument } from "./layout_document.js";

export async function resolveDocumentReferencesForPipeline(input: {
  needsReferences: boolean;
  segmentationSpans: StructuredSpan[];
  sections: Record<string, string[]>;
  bboxLayout: PdfLayoutDocument | null;
  layoutRegions: LayoutRegion[];
  layoutText: string;
  normalizedLines: string[];
  referenceSegmenter: ReferenceSegmenterOnnx | null;
  citationParser: CitationParserOnnx | null;
  patentCitationParser: PatentCitationParserOnnx | null;
}) {
  return referencePipeline.resolveDocumentReferences({
    ...input,
    normalizedLayout: input.bboxLayout ? buildLayoutDocument(input.bboxLayout) : null,
  });
}

