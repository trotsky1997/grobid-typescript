import { ParsedCitation } from "./types.js";

export function selectRenderableCitationTitle(citation: ParsedCitation): string | undefined {
  const current = normalizeCitationTitle(citation.title);
  if (current && !isWeakCitationTitle(current, citation)) {
    return current;
  }

  const trailingVenueTitle = extractTrailingTitleBeforeVenue(citation.raw, citation);
  if (trailingVenueTitle) {
    return trailingVenueTitle;
  }

  const spanTitle = citation.spans
    .filter((span) => span.label === "<title>")
    .map((span) => normalizeCitationTitle(span.text))
    .find((value) => value && !sameFoldLoose(value, citation.institution) && !sameFoldLoose(value, citation.publisher));
  if (spanTitle) {
    return spanTitle;
  }

  const noteTitle = citation.spans
    .filter((span) => span.label === "<note>")
    .map((span) => recoverRenderableTitleFromRaw(span.text))
    .find(Boolean);
  if (noteTitle) {
    return noteTitle;
  }

  return recoverRenderableTitleFromRaw(citation.raw) ?? current;
}

export function renderCitationDateText(citation: ParsedCitation): string {
  const raw = citation.publicationDate?.trim();
  if (!raw) {
    return "";
  }
  if (/^\d{4}\s*[.)-]\s*\d+\s*$/.test(raw) && citation.normalizedDate?.year) {
    return String(citation.normalizedDate.year);
  }
  if (
    /\baccessed\b/i.test(raw) ||
    /\b(?:corr|arxiv)\b/i.test(raw) ||
    /https?:\/\/|www\.|papers\.html/i.test(raw) ||
    /\baccessed\b/i.test(citation.raw) ||
    /\b(?:corr|arxiv)\b/i.test(citation.raw) ||
    /https?:\/\/|www\.|papers\.html/i.test(citation.raw)
  ) {
    if (citation.normalizedDate?.year) {
      return formatDateWhen(citation.normalizedDate);
    }
  }
  const leadingIsoDate = /^((?:19|20)\d{2}\s*-\s*\d{2}\s*-\s*\d{2})/.exec(raw);
  if (leadingIsoDate) {
    return leadingIsoDate[1].replace(/\s+/g, "");
  }
  if (citation.normalizedDate?.year) {
    const month = citation.normalizedDate.month ? `-${String(citation.normalizedDate.month).padStart(2, "0")}` : "";
    const day = citation.normalizedDate.day ? `-${String(citation.normalizedDate.day).padStart(2, "0")}` : "";
    if (month || day) {
      return `${citation.normalizedDate.year}${month}${day}`;
    }
    return String(citation.normalizedDate.year);
  }
  return raw;
}

export function formatDateWhen(value: { year?: number; month?: number; day?: number }): string {
  if (!value.year) {
    return "";
  }
  const parts = [String(value.year).padStart(4, "0")];
  if (value.month) {
    parts.push(String(value.month).padStart(2, "0"));
    if (value.day) {
      parts.push(String(value.day).padStart(2, "0"));
    }
  }
  return parts.join("-");
}

function normalizeCitationTitle(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const cleaned = value
    .replace(/^\s*(?:table|figure|fig\.?)\s*\d+\b[^.]{0,180}/i, " ")
    .replace(/^\s*(?:accessed|retrieved)\b[^.]{0,180}/i, " ")
    .replace(/^\s*(?:[A-Za-z]{3}\s+\d{1,2}\s+[A-Za-z]{3}\s*,?\s*(?:19|20)\d{2}|(?:19|20)\d{2}\s*[-/.]\s*\d{1,2}\s*[-/.]\s*\d{1,2})\b[^.]{0,120}/i, " ")
    .replace(/https?\s*:\s*\/\s*\/\S+/gi, " ")
    .replace(/\bwww\.\S+/gi, " ")
    .replace(/\bAccessed\b.*$/i, " ")
    .replace(/\b(?:CoRR|arXiv)\b\s*(?:abs)?\s*\/?\s*\d{4}\.\d{4,5}(?:v\d+)?/gi, " ")
    .replace(/\b[a-z0-9]{1,4}(?:\s+[a-z0-9]{1,4}){1,5}\b$/i, "")
    .replace(/\s+/g, " ")
    .replace(/[;,:-]+$/g, "")
    .trim();
  return cleaned || undefined;
}

function isWeakCitationTitle(value: string, citation: ParsedCitation): boolean {
  const lower = value.toLowerCase();
  const contributorHits = contributorSurnameHitCount(value, citation);
  return (
    /^\d{4}$/.test(value) ||
    /^(?:\d+|[a-z0-9_-]{1,8})$/i.test(value) ||
    /^(?:juu|jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)\b/i.test(value) ||
    /^(?:table|figure|fig\.?)\s*\d+\b/i.test(value) ||
    /^(?:accessed|retrieved)\b/i.test(value) ||
    /^https?:\/\//i.test(value) ||
    /(?:https?:\/\/|www\.|papers\.html|main_conference_papers\/)/i.test(value) ||
    /^\s*(?:19|20)\d{2}(?:\s*[-/.]\s*\d{1,2}){0,2}\s*$/i.test(value) ||
    /^(?:and|et\s+al\.?)\s+[A-Z]/i.test(value) ||
    sameFoldLoose(value, citation.institution) ||
    sameFoldLoose(value, citation.publisher) ||
    looksLikeSurnameLeadFragment(value) ||
    looksLikeDenseContributorPrefix(value) ||
    looksLikeMetricOrTableLead(value) ||
    isTrailingStopwordFragment(value) ||
    (value.includes(",") && contributorHits >= 1) ||
    contributorHits >= 2 ||
    (contributorHits >= 1 && lower.split(/\s+/).length <= 10)
  );
}

function recoverRenderableTitleFromRaw(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const compact = raw.replace(/\s+/g, " ").replace(/^\[?\s*\d+\s*\]?\s*[.)]?\s*/, "").trim();
  const patterns = [
    /(?:^|\.\s+)[^.]{1,160}?\.\s+([A-Z0-9][^.]{8,260}?)\.\s+(?:https?:\/\/|https?\s*:\s*\/\s*\/|www\.|CoRR|arXiv|[A-Z][^.]{0,80},\s*(?:19|20)\d{2}\b)/gi,
    /(?:^|\.\s+)([A-Z0-9][^.]{8,260}?)\.\s+(?:[A-Z][^.]{0,80},\s*(?:19|20)\d{2}\b|CoRR|arXiv|https?:\/\/|https?\s*:\s*\/\s*\/|www\.)/gi,
    /(?:^|\.\s+)([A-Z][^.]{8,260}?)\.\s+[A-Z][a-z-]+\s*,\s*(?:19|20)\d{2}\b/gi,
  ];
  const candidates: string[] = [];
  for (const pattern of patterns) {
    const matches = Array.from(compact.matchAll(pattern));
    for (let i = matches.length - 1; i >= 0; i -= 1) {
      const cleaned = normalizeCitationTitle(matches[i][1]);
      if (cleaned && !looksLikeDenseContributorPrefix(cleaned) && !looksLikeSurnameLeadFragment(cleaned)) {
        candidates.push(cleaned);
      }
    }
  }
  const best = candidates.sort((left, right) => scoreRecoveredCitationTitle(right) - scoreRecoveredCitationTitle(left))[0];
  if (best) {
    return best;
  }

  const sentenceParts = compact.split(/\s+\.\s+/).map((part) => normalizeCitationTitle(part)).filter(Boolean) as string[];
  return sentenceParts
    .filter((part) => part.length >= 12 && !looksLikeDenseContributorPrefix(part) && !looksLikeSurnameLeadFragment(part))
    .sort((left, right) => scoreRecoveredCitationTitle(right) - scoreRecoveredCitationTitle(left))[0];
}

function extractTrailingTitleBeforeVenue(raw: string | undefined, citation: ParsedCitation): string | undefined {
  if (!raw) return undefined;
  const compact = raw.replace(/\s+/g, " ").replace(/^\[?\s*\d+\s*\]?\s*[.)]?\s*/, "").trim();
  const patterns = [
    /\.\s+([A-Z][^.]{6,260}?)\s*,\s*(?:19|20)\d{2}\b/gi,
    /\.\s+([A-Z][^.]{8,260}?)\.\s+[A-Z][A-Za-z\s-]{2,80},\s*(?:19|20)\d{2}\b/gi,
    /\.\s+([A-Z][^.]{8,260}?)\.\s+CoRR\b/gi,
    /\.\s+([A-Z][^.]{8,260}?)\.\s+arXiv\b/gi,
  ];
  const candidates: string[] = [];
  for (const pattern of patterns) {
    const matches = Array.from(compact.matchAll(pattern));
    for (let i = matches.length - 1; i >= 0; i -= 1) {
      const cleaned = normalizeCitationTitle(matches[i][1]);
      if (
        cleaned &&
        !looksLikeDenseContributorPrefix(cleaned) &&
        !looksLikeSurnameLeadFragment(cleaned) &&
        contributorSurnameHitCount(cleaned, citation) < 2 &&
        !/^(?:and|et\s+al\.?)\s+[A-Z]/i.test(cleaned)
      ) {
        candidates.push(cleaned);
      }
    }
  }
  return candidates.sort((left, right) => scoreRecoveredCitationTitle(right) - scoreRecoveredCitationTitle(left))[0];
}

function scoreRecoveredCitationTitle(value: string): number {
  let score = value.length;
  const commaCount = (value.match(/,/g) ?? []).length;
  score -= commaCount * 18;
  if (/https?:\/\/|www\./i.test(value)) score -= 50;
  if (looksLikeDenseContributorPrefix(value)) score -= 60;
  if (looksLikeSurnameLeadFragment(value)) score -= 80;
  if (looksLikeMetricOrTableLead(value)) score -= 120;
  if (isTrailingStopwordFragment(value)) score -= 80;
  if (commaCount >= 2) score -= 80;
  if (/[a-z]{3,}/.test(value)) score += 25;
  if (/\b(?:models?|benchmark|report|services|management|reasoning|knowledge|language|technical)\b/i.test(value)) score += 20;
  return score;
}

function looksLikeSurnameLeadFragment(value: string): boolean {
  return /^[A-Z][A-Za-z'`.-]+\s*,\s*[A-Z](?:[A-Za-z'`.-]+|\s+[A-Z])+/.test(value);
}

function sameFoldLoose(left: string | undefined, right: string | undefined): boolean {
  if (!left || !right) return false;
  const normalize = (value: string) => value.toLowerCase().replace(/[\s\p{P}]+/gu, "");
  return normalize(left) === normalize(right);
}

function looksLikeDenseContributorPrefix(value: string): boolean {
  const compact = value.replace(/\s+/g, " ").trim();
  const personPairs = compact.match(/\b[\p{Lu}][\p{L}'`.-]+\s+[\p{Lu}][\p{L}'`.-]+\b/gu) ?? [];
  return personPairs.length >= 2 || ((compact.match(/,/g) ?? []).length >= 2 && /\band\b/i.test(compact));
}

function contributorSurnameHitCount(value: string, citation: ParsedCitation): number {
  const compact = value.toLowerCase();
  const surnames = [...citation.authors, ...citation.editors]
    .map((name) => name.split(/\s+/).filter(Boolean).slice(-1)[0]?.toLowerCase())
    .filter(Boolean);
  let hits = 0;
  for (const surname of surnames) {
    if (surname && compact.includes(surname)) hits += 1;
  }
  return hits;
}

function looksLikeMetricOrTableLead(value: string): boolean {
  return /\b(?:table\s*\d+|accuracy|benchmark|score|ratio column|pricing is normalized|for all reasoning models|show that)\b/i.test(value);
}

function isTrailingStopwordFragment(value: string): boolean {
  return /\b(?:with|for|of|to|via|using|through|in|on|by|from|and|or)\s*$/i.test(value);
}
