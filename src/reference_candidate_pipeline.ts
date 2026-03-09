import { SequenceItemOrigin, StructuredSpan } from "./types.js";
import { PrioritizedReferenceCandidate, prioritizeReferenceTextCandidates } from "./reference_order_pipeline.js";
import { scoreReferencesText } from "./reference_score_pipeline.js";
import { selectSectionCandidateFromSpans as selectSectionCandidateFromSpansImpl } from "./reference_section_pipeline.js";
import {
  extractReferencesFromBboxLayout,
  extractReferencesFromDetectorRegions,
  extractReferencesFromLayoutDocument,
  extractReferencesFromLayoutText,
  extractReferencesTextFromPlain,
} from "./reference_extract_pipeline.js";

export interface ReferenceSectionCandidate {
  text: string;
  lineOrigins?: SequenceItemOrigin[];
}

export function selectSectionCandidateFromSpans(
  spans: StructuredSpan[],
  keys: string[],
): { text: string; lineOrigins: SequenceItemOrigin[] } | undefined {
  return selectSectionCandidateFromSpansImpl(spans, keys, shouldRejectReferencesText);
}

export function isTrustedReferenceSectionCandidate(
  candidate: { text: string; lineOrigins: SequenceItemOrigin[] } | undefined,
  totalPages: number,
): boolean {
  if (!candidate) return false;
  const lines = candidate.text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) return false;
  if (lines.some((line) => /^(references|reference|bibliography)$/i.test(line))) return true;
  const firstPage = candidate.lineOrigins.find((origin) => origin.pageIndex !== undefined)?.pageIndex;
  if (firstPage === undefined) return false;
  return firstPage >= (totalPages > 0 ? Math.max(1, Math.floor(totalPages * 0.5)) : 1);
}

export function buildReferenceTextCandidates(
  primary: string | undefined,
  detectorAware: string | undefined,
  layoutAware: string | undefined,
  bboxReconstructed: string | undefined,
  layoutReconstructed: string | undefined,
  fallback: string | undefined,
  sectionCandidate?: { text: string; lineOrigins: SequenceItemOrigin[] },
): PrioritizedReferenceCandidate[] {
  const out: PrioritizedReferenceCandidate[] = [];
  const seen = new Set<string>();
  const candidates = prioritizeReferenceTextCandidates([
    layoutAware ? { text: layoutAware, source: "layout", headingAnchored: true } : undefined,
    sectionCandidate ? { ...sectionCandidate, source: "section", headingAnchored: false } : (primary ? { text: primary, source: "section", headingAnchored: false } : undefined),
    bboxReconstructed ? { text: bboxReconstructed, source: "bbox", headingAnchored: true } : undefined,
    layoutReconstructed ? { text: layoutReconstructed, source: "layout-text", headingAnchored: true } : undefined,
    detectorAware ? { text: detectorAware, source: "detector", headingAnchored: false } : undefined,
    fallback ? { text: fallback, source: "plain", headingAnchored: true } : undefined,
  ]);
  for (const candidate of candidates) {
    const normalized = candidate.text.trim();
    const key = normalized.slice(0, 2000);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ text: normalized, lineOrigins: candidate.lineOrigins, source: candidate.source });
  }
  return out;
}

export {
  extractReferencesFromBboxLayout,
  extractReferencesFromDetectorRegions,
  extractReferencesFromLayoutDocument,
  extractReferencesFromLayoutText,
  extractReferencesTextFromPlain,
  scoreReferencesText,
};

export function selectSectionText(sections: Record<string, string[]>, keys: string[]): string | undefined {
  for (const key of keys) {
    const values = sections[key];
    if (values && values.length > 0) return values.join("\n\n").trim() || undefined;
  }
  return undefined;
}

export function shouldRejectReferencesText(text: string): boolean {
  const compact = text.replace(/\s+/g, " ").trim();
  const lead = compact.slice(0, 500);
  return (
    /\bA\.?\d*\s+Model Configurations\b/.test(text) ||
    /\bAppendix\b/i.test(text) ||
    /\bTable\s+[67]\b/.test(text) ||
    /\bCompliance Metadata\b/.test(text) ||
    /\bSummary and Provider Selection Rationale\b/i.test(text) ||
    /\bCoverage of Providers and Model Families\b/i.test(text) ||
    /^(?:table|figure|fig\.?)\s*\d+\b/i.test(lead) ||
    /\bpricing is normalized\b/i.test(lead) ||
    /\bfor all reasoning models\b/i.test(lead) ||
    /\bthe table also highlights\b/i.test(lead) ||
    /\baccording to the default configu/i.test(lead) ||
    /\bmonitor their support for reasoning parameters\b/i.test(lead) ||
    /^\s*(?:juu|jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)\b/i.test(lead) ||
    /^\s*(?:19|20)\d{2}\s*[-/.]\s*\d{1,2}\s*[-/.]\s*\d{1,2}\b/.test(lead) ||
    /^\s*accessed\b/i.test(lead)
  );
}
