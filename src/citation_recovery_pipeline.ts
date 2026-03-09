import { ParsedCitation } from "./types.js";
import {
  cleanupRecoveredTitle,
  countContributorSurnameHits,
  extractLeadingSentence,
  looksLikeBareContributorPrefix,
  looksLikeContributorPrefix,
  looksLikeDenseContributorText,
  looksLikeIdentifierText,
  looksLikeJournalTitle,
  looksLikePersonList,
  looksLikeProceedingsTitle,
  normalizeFieldText,
  normalizePersonName,
  sameFold,
  stripUrlArtifactsFromTitle,
} from "./citation_text_pipeline.js";

export function repairCitationTitleFromRaw(citation: ParsedCitation): string | undefined {
  const currentTitle = stripUrlArtifactsFromTitle(normalizeFieldText(citation.title));
  const leadingSentence = extractLeadingSentence(citation.raw);
  if (
    currentTitle &&
    !looksLikePersonList(currentTitle) &&
    !looksLikeDenseContributorText(currentTitle) &&
    !/^\d{4}$/.test(currentTitle) &&
    currentTitle.length >= 8 &&
    !/^(?:\d+|[a-z0-9_-]{1,8})$/i.test(currentTitle) &&
    !matchesContributorField(currentTitle, citation) &&
    !looksLikeContributorPrefix(currentTitle, citation.authors, citation.editors) &&
    !looksLikeBareContributorPrefix(currentTitle) &&
    countContributorSurnameHits(currentTitle, citation.authors, citation.editors) < 2 &&
    !(currentTitle.includes(",") && countContributorSurnameHits(currentTitle, citation.authors, citation.editors) >= 1 && currentTitle.length < 48) &&
    !sameFold(currentTitle, leadingSentence)
  ) {
    return currentTitle;
  }
  const inferred = inferTitleFromNarrativeText(citation.raw, citation.authors, citation.editors);
  if (!inferred) return currentTitle;
  if (
    !currentTitle ||
    /^\d{4}$/.test(currentTitle) ||
    (looksLikePersonList(currentTitle) && !looksLikePersonList(inferred)) ||
    currentTitle.length < 20 && inferred.length > currentTitle.length + 10
  ) {
    return inferred;
  }
  return currentTitle;
}

export function recoverTitleFromRawContext(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const compact = raw.replace(/\s+/g, " ").replace(/^\[?\s*\d+\s*\]?\s*[.)]?\s*/, "").trim();
  const candidates: string[] = [];
  for (const match of compact.matchAll(/(?:^|\.\s+)[^.]{1,160}?\.\s+([A-Z0-9][^.]{8,260}?)\.\s+(?:https?:\/\/|https?\s*:\s*\/\s*\/|www\.|CoRR|arXiv|[A-Z][^.]{0,80},\s*(?:19|20)\d{2}\b)/gi)) candidates.push(match[1]);
  for (const match of compact.matchAll(/(?:^|\.\s+)([A-Z0-9][^.]{8,260}?)\.\s+(?:[A-Z][^.]{0,80},\s*(?:19|20)\d{2}\b|CoRR|arXiv|https?:\/\/|https?\s*:\s*\/\s*\/|www\.)/gi)) candidates.push(match[1]);
  for (let i = candidates.length - 1; i >= 0; i -= 1) {
    const cleaned = cleanupRecoveredTitle(candidates[i]);
    if (cleaned) return cleaned;
  }
  return undefined;
}

export function recoverTitleFromSpans(citation: ParsedCitation): string | undefined {
  const titleSpanCandidates = citation.spans
    .filter((span) => span.label === "<title>")
    .map((span) => cleanupRecoveredTitle(stripUrlArtifactsFromTitle(span.text)))
    .filter((value): value is string => Boolean(value));
  for (const candidate of titleSpanCandidates) {
    if (!sameFold(candidate, citation.institution) && !sameFold(candidate, citation.publisher) && !looksLikeDenseContributorText(candidate) && !looksLikePersonList(candidate)) {
      return candidate;
    }
  }
  const noteCandidates = citation.spans
    .filter((span) => span.label === "<note>")
    .map((span) => inferTitleFromNarrativeText(span.text, citation.authors, citation.editors))
    .filter((value): value is string => Boolean(value));
  return noteCandidates[0];
}

export function inferTitleFromNarrativeText(
  raw: string | undefined,
  authors: string[] = [],
  editors: string[] = [],
): string | undefined {
  if (!raw) return undefined;
  let text = raw.replace(/\s+/g, " ").trim();
  if (!text) return undefined;
  text = text.replace(/^\[?\s*\d+\s*\]?\s*[.)]?\s*/, "").replace(/^\d+\s*]\s*/, "").trim();
  const corporateWebMatches = Array.from(
    text.matchAll(/(?:^|\.\s+)([^.]{1,120}?)\s*\.\s+([^.]{6,260}?)\.\s+(?:https?:\/\/|https?\s*:\s*\/\s*\/|www\.)/gi),
  );
  const corporateWebMatch = corporateWebMatches.at(-1);
  if (corporateWebMatch) {
    const recovered = cleanupRecoveredTitle(corporateWebMatch[2]);
    if (recovered) return recovered;
  }
  const titleBeforeContextMatches = Array.from(
    text.matchAll(/(?:^|\. )([A-Z0-9][^.]{6,260}?)\.\s+(?:CoRR|arXiv|https?:\/\/|https?\s*:\s*\/\s*\/|www\.|[A-Z][A-Za-z&'`.-]+(?:\s+[A-Z][A-Za-z&'`.-]+){0,4}\s*,\s*(?:19|20)\d{2}\b)/gi),
  );
  const titleBeforeContextMatch = titleBeforeContextMatches.at(-1);
  if (titleBeforeContextMatch) {
    const recovered = cleanupRecoveredTitle(titleBeforeContextMatch[1]);
    if (recovered) return recovered;
  }
  const firstSentenceMatch = text.match(/^(.+?)\s+\.\s+(.+)$/);
  if (firstSentenceMatch) {
    const prefix = firstSentenceMatch[1].trim();
    const suffix = firstSentenceMatch[2].trim();
    if (looksLikeContributorPrefix(prefix, authors, editors) || looksLikeBareContributorPrefix(prefix) || looksLikeCorporateContributorPrefix(prefix, suffix)) {
      text = suffix;
    }
  }
  text = text
    .replace(/\b(?:CoRR|arXiv)\b\s*(?:abs)?\s*\/?\s*\d{4}\.\d{4,5}(?:v\d+)?/gi, " ")
    .replace(/\bdoi\s*:?\s*10\.\S+/gi, " ")
    .replace(/\bAccessed\b.*$/i, " ")
    .replace(/https?\s*:\s*\/\s*\/\S+/gi, " ")
    .replace(/\bwww\.\S+/gi, " ")
    .replace(/\b(?:19|20)\d{2}\b(?:\s*[.,;:]\s*\d+)?\s*$/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const sentence = text.split(/\.\s+/)[0]?.trim() ?? "";
  const cleaned = normalizeFieldText(sentence);
  if (!cleaned || cleaned.length < 12 || looksLikePersonList(cleaned) || looksLikeIdentifierText(cleaned)) return undefined;
  return cleaned;
}

function matchesContributorField(value: string, citation: ParsedCitation): boolean {
  const normalized = normalizePersonName(value);
  if (!normalized) return false;
  const contributors = [...citation.authors, ...citation.editors, citation.publisher, citation.institution]
    .filter(Boolean)
    .map((item) => normalizePersonName(item!))
    .filter(Boolean);
  return contributors.some((item) => item === normalized);
}

function looksLikeCorporateContributorPrefix(prefix: string, suffix: string): boolean {
  const compact = prefix.replace(/\s+/g, " ").trim();
  if (!compact || !suffix) return false;
  if (looksLikeJournalTitle(compact) || looksLikeProceedingsTitle(compact) || /[,:;]/.test(compact)) return false;
  const words = compact.split(/\s+/);
  if (words.length > 6) return false;
  if (words.length === 1) return /^[\p{Lu}\d][\p{L}\d&'`.-]{1,}$/u.test(compact);
  return /^[\p{Lu}\d][\p{L}\d&'`.-]*(?:\s+[\p{Lu}\d][\p{L}\d&'`.-]*)+$/u.test(compact);
}
