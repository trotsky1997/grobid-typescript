import { ReferenceSegmentParseResult, SequenceItemOrigin } from "./types.js";
import { cleanReferenceItems, reconcileReferenceItems, splitReferenceItems, trimReferenceLead, trimReferenceTail } from "./reference_cleanup_pipeline.js";
import { isAcceptableResolvedReferenceSet, scoreReferenceItems } from "./reference_score_pipeline.js";

export async function resolveSegmentedReferenceItems(input: {
  segmenter: {
    segmentTextDetailed: (text: string, lineOrigins?: SequenceItemOrigin[]) => Promise<ReferenceSegmentParseResult>;
  } | null;
  candidates: Array<{ text: string; lineOrigins?: SequenceItemOrigin[] }>;
  fallbackText: string | undefined;
}): Promise<string[]> {
  const { segmenter, candidates, fallbackText } = input;
  if (!segmenter) {
    return fallbackText ? resolvePlainReferenceItems(fallbackText) : [];
  }

  let references: string[] = [];
  for (const candidate of candidates) {
    const segmented = await segmenter.segmentTextDetailed(candidate.text, candidate.lineOrigins);
    const segmentedItems = segmented.segments.map((item) => item.reference).filter(Boolean);
    const extracted = reconcileReferenceItems(segmentedItems, candidate.text);
    if (isAcceptableResolvedReferenceSet(extracted, segmented, candidate.lineOrigins)) {
      return cleanReferenceItems(extracted);
    }
    if (references.length === 0 && extracted.length > 0) {
      references = extracted;
    }
  }

  if (references.length === 0 && fallbackText) {
    const segmented = await segmenter.segmentTextDetailed(fallbackText);
    const extracted = reconcileReferenceItems(segmented.segments.map((item) => item.reference).filter(Boolean), fallbackText);
    if (extracted.length > 0) {
      references = extracted;
    }
  }

  return cleanReferenceItems(references);
}

export function resolvePlainReferenceItems(text: string | undefined): string[] {
  if (!text) return [];
  return reconcileReferenceItems(
    splitReferenceItems(trimReferenceLead(trimReferenceTail(text.split(/\r?\n/)))),
    text,
  );
}

export function preferPlainReferenceItems(input: {
  current: string[];
  plainReferencesText: string | undefined;
  alreadyStructuredFromLayout: boolean;
}): string[] {
  const directPlainReferences = resolvePlainReferenceItems(input.plainReferencesText);
  if (!input.alreadyStructuredFromLayout && scoreReferenceItems(directPlainReferences) > scoreReferenceItems(input.current)) {
    return cleanReferenceItems(directPlainReferences);
  }
  return cleanReferenceItems(input.current);
}
