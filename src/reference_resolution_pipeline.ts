import { CitationParserOnnx } from "./citation_onnx.js";
import { PatentCitationParserOnnx } from "./patent_citation_onnx.js";
import { ReferenceSegmenterOnnx } from "./reference_segmenter_onnx.js";
import { ParsedCitation, ParsedPatentCitation, SequenceItemOrigin } from "./types.js";
import { resolveReferenceItems } from "./reference_item_pipeline.js";
import { resolveStructuredReferenceEntries } from "./reference_structure_pipeline.js";

export interface ResolvedReferences {
  references: string[];
  structuredReferences: ParsedCitation[];
  patentCitations: ParsedPatentCitation[];
}

export async function resolveStructuredReferences(input: {
  referenceSegmenter: ReferenceSegmenterOnnx | null;
  citationParser: CitationParserOnnx | null;
  patentCitationParser: PatentCitationParserOnnx | null;
  candidates: Array<{ text: string; lineOrigins?: SequenceItemOrigin[] }>;
  plainReferencesText: string | undefined;
  fallbackText: string | undefined;
  needsReferences: boolean;
}): Promise<ResolvedReferences> {
  const references = input.needsReferences
    ? await resolveReferenceItems({
        segmenter: input.referenceSegmenter,
        candidates: input.candidates,
        plainReferencesText: input.plainReferencesText,
        fallbackText: input.fallbackText,
      })
    : [];

  const { structuredReferences, patentCitations } = await resolveStructuredReferenceEntries({
    needsReferences: input.needsReferences,
    references,
    citationParser: input.citationParser,
    patentCitationParser: input.patentCitationParser,
  });

  return {
    references,
    structuredReferences,
    patentCitations,
  };
}
