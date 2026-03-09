import { SequenceItemOrigin } from "./types.js";
import { scoreReferencesText } from "./reference_candidate_pipeline.js";

export type ReferenceCandidateSource = "layout" | "section" | "bbox" | "layout-text" | "detector" | "plain";

export interface PrioritizedReferenceCandidate {
  text: string;
  lineOrigins?: SequenceItemOrigin[];
  source: ReferenceCandidateSource;
}

export function prioritizeReferenceTextCandidates(
  rawCandidates: Array<
    | {
        text: string | undefined;
        lineOrigins?: SequenceItemOrigin[];
        source: ReferenceCandidateSource;
        headingAnchored: boolean;
      }
    | undefined
  >,
): PrioritizedReferenceCandidate[] {
  const candidates = rawCandidates.filter(
    (candidate): candidate is {
      text: string;
      lineOrigins?: SequenceItemOrigin[];
      source: ReferenceCandidateSource;
      headingAnchored: boolean;
    } => Boolean(candidate?.text?.trim()),
  );
  const orderedSources: ReferenceCandidateSource[] = ["layout", "section", "bbox", "layout-text", "detector", "plain"];
  const ranked = candidates
    .map((candidate) => ({
      ...candidate,
      score: scoreReferencesText(candidate.text),
      priority: orderedSources.indexOf(candidate.source),
    }))
    .sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      return b.score - a.score;
    });

  const primary = ranked.find((candidate) => candidate.score > Number.NEGATIVE_INFINITY);
  if (!primary) return [];

  const fallbacks = ranked.filter((candidate) => candidate !== primary && candidate.score > Number.NEGATIVE_INFINITY / 2);
  return [primary, ...fallbacks].map(({ text, lineOrigins, source }) => ({ text, lineOrigins, source }));
}
