import { ReferenceSegmentParseResult, SequenceItemOrigin } from "./types.js";
import { shouldRejectReferencesText } from "./reference_candidate_pipeline.js";

export function isAcceptableResolvedReferenceSet(
  items: string[],
  result: ReferenceSegmentParseResult,
  lineOrigins: SequenceItemOrigin[] | undefined,
): boolean {
  if (items.length === 0) return false;
  const score = scoreReferenceItems(items) + scoreReferenceParseResult(result);
  return lineOrigins?.length ? score > -8 : score > 0;
}

export function scoreReferenceItems(items: string[]): number {
  if (items.length === 0) return Number.NEGATIVE_INFINITY;
  let score = Math.min(items.length, 80);
  const first = items[0] ?? "";
  const firstFive = items.slice(0, 5);
  const mergedBracketCount = items.reduce((sum, item) => sum + Math.max((item.match(/\[\s*\d+\s*\]/g) ?? []).length - 1, 0), 0);
  const appendixHits = items.reduce((sum, item) => sum + Array.from(item.matchAll(/\b(?:appendix|compliance metadata|coverage of providers and model families|ethical considerations|table\s+[67]|A\.1|A\.2|A\.3)\b/gi)).length, 0);
  const shortCount = items.filter((item) => item.length < 40).length;
  const yearCount = items.filter((item) => /\b(19|20)\d{2}\b/.test(item)).length;
  const urlCount = items.filter((item) => /https?:\/\/|www\.|Accessed\s*:/i.test(item)).length;
  const frontMatterHits = items.filter(looksLikeFrontMatterReferenceItem).length;
  const frontMatterHitsInLead = firstFive.filter(looksLikeFrontMatterReferenceItem).length;
  const giantItems = items.filter((item) => item.length > 900).length;
  const explicitCorrespondenceHits = items.filter((item) => /\b(material\s*&\s*correspondence|email\s*:|corresponding authors?)\b/i.test(item)).length;
  if (first.length < 60 || !/^[A-Z]/.test(first)) score -= 12;
  if (!looksLikeCitationReferenceItem(first)) score -= 24;
  score += yearCount * 0.5;
  score += urlCount * 0.5;
  score -= mergedBracketCount * 4;
  score -= appendixHits * 6;
  score -= shortCount * 2;
  score -= frontMatterHits * 8;
  score -= frontMatterHitsInLead * 18;
  score -= giantItems * 20;
  score -= explicitCorrespondenceHits * 40;
  return score;
}

export function scoreReferenceParseResult(result: ReferenceSegmentParseResult): number {
  if (result.spans.length === 0) return 0;
  const referenceSpans = result.spans.filter((span) => span.label === "<reference>");
  if (referenceSpans.length === 0) return -8;
  const avgConfidence = referenceSpans.reduce((sum, span) => sum + span.confidence, 0) / referenceSpans.length;
  return avgConfidence * 12;
}

export function scoreReferencesText(text: string): number {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) return Number.NEGATIVE_INFINITY;
  let score = 0;
  const firstLead = lines.findIndex(looksLikeCitationReferenceItem);
  if (firstLead === -1) score -= 10;
  else score += Math.max(0, 8 - Math.min(firstLead, 8));
  const referenceLeadCount = lines.filter(looksLikeCitationReferenceItem).length;
  const urlCount = Array.from(text.matchAll(/https?:\/\/|www\./g)).length;
  const appendixHits = Array.from(text.matchAll(/\b(?:appendix|compliance metadata|summary and provider selection rationale|table\s+[67]|A\.\d+|model configurations)\b/gi)).length;
  const metricLeadCount = lines.filter((line) => /^(p\s*[=<]|gpt-|gemini-|deepseek-|qwen\s|\[D\s*:)/i.test(line)).length;
  score += Math.min(referenceLeadCount, 16);
  score += Math.min(urlCount, 12) * 0.5;
  score -= appendixHits * 4;
  score -= metricLeadCount * 3;
  if (shouldRejectReferencesText(text)) score -= 12;
  return score;
}

function looksLikeFrontMatterReferenceItem(item: string): boolean {
  return /\b(corresponding authors?|material\s*&\s*correspondence|email\s*:)\b/i.test(item) || /\b(university|department|laboratory|school|college|hong kong|china)\b/i.test(item) || /^\d+\s*[A-Z][A-Za-z]/.test(item);
}

function looksLikeCitationReferenceItem(item: string): boolean {
  return /\b(19|20)\d{2}\b/.test(item) || /https?:\/\/|www\./i.test(item) || /^[A-Z][A-Za-z'`.-]+,\s+[A-Z]/.test(item) || /^\[?\d+\]?([.)])?\s+/.test(item);
}
