import { ReferenceSegmentParseResult, SequenceItemOrigin } from "./types.js";
import { cleanReferenceItems } from "./reference_cleanup_pipeline.js";
import { scoreReferenceParseResult } from "./reference_score_pipeline.js";
import { preferPlainReferenceItems, resolveSegmentedReferenceItems } from "./reference_segment_pipeline.js";

export function resolveReferenceItems(input: {
  segmenter: {
    segmentTextDetailed: (text: string, lineOrigins?: SequenceItemOrigin[]) => Promise<ReferenceSegmentParseResult>;
  } | null;
  candidates: Array<{ text: string; lineOrigins?: SequenceItemOrigin[] }>;
  plainReferencesText: string | undefined;
  fallbackText: string | undefined;
}): Promise<string[]> {
  return resolveReferenceItemsImpl(input.segmenter, input.candidates, input.plainReferencesText, input.fallbackText);
}

async function resolveReferenceItemsImpl(
  referenceSegmenter: {
    segmentTextDetailed: (text: string, lineOrigins?: SequenceItemOrigin[]) => Promise<ReferenceSegmentParseResult>;
  } | null,
  candidates: Array<{ text: string; lineOrigins?: SequenceItemOrigin[] }>,
  plainReferencesText: string | undefined,
  fallbackText: string | undefined,
): Promise<string[]> {
  let references = await resolveSegmentedReferenceItems({
    segmenter: referenceSegmenter,
    candidates,
    fallbackText,
  });
  const alreadyStructuredFromLayout = candidates.some((candidate) => candidate.lineOrigins?.length);
  references = preferPlainReferenceItems({
    current: references,
    plainReferencesText,
    alreadyStructuredFromLayout,
  });
  return cleanReferenceItems(references);
}
