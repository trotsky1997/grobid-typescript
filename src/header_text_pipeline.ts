import { compareStructuredSpans } from "./span_provenance.js";
import { HeaderFieldMap, HeaderParseResult, ParsedPdfSections, SegmentationParseResult, StructuredSpan } from "./types.js";
import { dehyphenizeHeaderText } from "./header_correction_pipeline.js";
import { selectSpanTexts } from "./header_span_pipeline.js";

export function chooseTitleText(
  headerResult: HeaderParseResult,
  segmentationResult: SegmentationParseResult,
  headerFields: HeaderFieldMap,
  heuristicTitle: string,
): string {
  const candidates = [
    ...selectSpanTexts(headerResult.spans, ["title"], 0.01),
    ...(headerFields.title ?? []),
    ...selectHeaderLikeTitleCandidates(segmentationResult.spans),
    heuristicTitle,
  ]
    .map((text) => text?.trim())
    .filter((text): text is string => Boolean(text))
    .map((text) => ({ text, score: scoreTitleCandidate(text) }))
    .sort((a, b) => b.score - a.score || b.text.length - a.text.length);
  const rescued = rescueTruncatedTitle(candidates.map((candidate) => candidate.text));
  return rescued ?? candidates[0]?.text ?? heuristicTitle;
}

export function chooseAbstractText(
  modelAbstract: string | undefined,
  heuristicAbstract: string | undefined,
  title: string,
): string | undefined {
  const candidates = [modelAbstract, heuristicAbstract]
    .map((text) => sanitizeAbstractText(text, title))
    .filter((text): text is string => Boolean(text))
    .map((text) => ({ text, score: scoreAbstractText(text) }))
    .sort((a, b) => b.score - a.score);
  return candidates[0]?.text;
}

export function firstNonEmpty(values?: string[]): string | undefined {
  return values?.map((value) => value.trim()).find(Boolean);
}

function selectHeaderLikeTitleCandidates(spans: StructuredSpan[]): string[] {
  const headerTexts = spans
    .filter((span) => span.label === "<header>")
    .sort(compareStructuredSpans)
    .slice(0, 4)
    .map((span) => span.text);
  const combined: string[] = [];
  for (let i = 0; i < headerTexts.length - 1; i += 1) {
    const first = headerTexts[i]?.trim();
    const second = headerTexts[i + 1]?.trim();
    if (!first || !second) continue;
    if (looksComposableTitleLine(first) && looksComposableTitleLine(second)) {
      combined.push(`${first} ${second}`.replace(/\s+/g, " ").trim());
    }
  }
  return [...headerTexts, ...combined];
}

function sanitizeAbstractText(text: string | undefined, title: string): string | undefined {
  if (!text) return undefined;
  let normalized = dehyphenizeHeaderText(text).replace(/\s+/g, " ").trim();
  normalized = normalized.replace(/\*?\s*Corresponding author\b[^.]*\.?/gi, " ").trim();
  normalized = normalized.replace(/\bFigure\s+\d+:\s[^.]*\.?/gi, " ").trim();
  normalized = normalized.replace(/\bThis illustration is partially generated[^.]*\.?/gi, " ").trim();
  normalized = normalized.replace(/[^.?!]*\billustration is partially generated[^.?!]*[.?!]?/gi, " ").trim();
  normalized = normalized.replace(/,\s+of [^.?!]{1,80}\.\s+(?=[a-z])/g, ", ").trim();
  if (title) normalized = normalized.replace(new RegExp(`^${escapeRegExp(title)}\\s*`, "i"), "").trim();
  normalized = normalized.replace(/^.*?\barxiv:\d{4}\.\d{4,5}(?:v\d+)?\s+\[[^\]]+\]\s+\d{1,2}\s+[A-Za-z]{3}\s+\d{4}\s*/i, "").trim();
  normalized = normalized.replace(/^.*?\b(?:abstract)\b[:\s-]*/i, "").trim();
  const discourseStart = normalized.match(/\b(?:This paper|We present|We propose|In this paper|This work)\b/i);
  if (discourseStart && discourseStart.index && discourseStart.index > 0) {
    normalized = normalized.slice(discourseStart.index).trim();
  }
  normalized = normalized.replace(/\s+\d+\s*$/, "").trim();
  normalized = normalized.replace(/\s+/g, " ").trim();
  return normalized || undefined;
}

function scoreAbstractText(text: string): number {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return Number.NEGATIVE_INFINITY;
  let score = 0;
  const words = normalized.split(/\s+/).length;
  score += Math.min(words, 220) / 8;
  if (/^[A-Z]/.test(normalized)) score += 6; else score -= 10;
  if (/\bthis paper\b|\bwe present\b|\bwe propose\b/i.test(normalized)) score += 8;
  if (/\bintroduction\b/i.test(normalized)) score -= 10;
  if (/^\w+\s+\w+\s+\w+\s+\(/.test(normalized)) score -= 6;
  if (words < 40) score -= 8;
  return score;
}

function scoreTitleCandidate(text: string): number {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return Number.NEGATIVE_INFINITY;
  let score = 0;
  const words = normalized.split(/\s+/);
  const commaCount = (normalized.match(/,/g) ?? []).length;
  const digitMarkerCount = (normalized.match(/\d+[,*†‡]?/g) ?? []).length;
  const affiliationHits = Array.from(
    normalized.matchAll(/\b(university|department|laboratory|school|college|institute|center|centre|china|hong kong|email)\b/gi),
  ).length;
  score += Math.min(normalized.length, 180) / 12;
  score += Math.min(words.length, 18);
  score += normalized.includes(":") ? 6 : 0;
  score += /^[A-Z]/.test(normalized) ? 3 : 0;
  score -= commaCount * 4;
  score -= digitMarkerCount * 2;
  score -= affiliationHits * 10;
  score -= /https?:\/\/|www\.|@/.test(normalized) ? 20 : 0;
  score -= words.length < 4 ? 12 : 0;
  score -= normalized.length > 260 ? 20 : 0;
  score -= /(?:with|for|of|to|via|using|through|in|on|by|from|and|or)$/i.test(normalized) ? 18 : 0;
  score -= /[a-z][A-Z]|[A-Z]{2,}[a-z]{2,}[A-Z]/.test(normalized) ? 8 : 0;
  score += /(?:memory|language|model|models|reasoning|chemical|framework|report|benchmark|services|api|apis|technical)/i.test(normalized) ? 6 : 0;
  return score;
}

function rescueTruncatedTitle(candidates: string[]): string | undefined {
  const unique = Array.from(new Set(candidates.map((value) => value.replace(/\s+/g, " ").trim()).filter(Boolean)));
  const suffixStop = /\b(?:with|for|of|to|via|using|through|in|on|by|from|and|or)$/i;
  for (const shortValue of unique) {
    if (!suffixStop.test(shortValue)) continue;
    const normalizedShort = normalizeLoose(shortValue);
    const expanded = unique
      .filter((candidate) => candidate.length > shortValue.length + 8)
      .find((candidate) => normalizeLoose(candidate).startsWith(normalizedShort));
    if (expanded) {
      return expanded;
    }
  }
  return undefined;
}

function normalizeLoose(value: string): string {
  return value.toLowerCase().replace(/[\s\p{P}]+/gu, "");
}

function looksComposableTitleLine(value: string): boolean {
  return (
    value.length >= 8 &&
    value.length <= 80 &&
    !/@/.test(value) &&
    !/\b(?:university|laboratory|department|school|college|institute|abstract|introduction)\b/i.test(value) &&
    !/\d+[,*†‡]?\b/.test(value)
  );
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
