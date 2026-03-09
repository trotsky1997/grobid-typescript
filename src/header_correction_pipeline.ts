import { ParsedDate } from "./types.js";
import type { AssembledHeaderMetadata } from "./header_metadata.js";
import { dedupeStrings } from "./header_span_pipeline.js";

const HEADER_DOI_RE = /10\.\d{4,9}\/\S+/gi;

export function normalizeKeywords(values: string[]): string[] {
  return dedupeStrings(
    values
      .map(cleanKeywordField)
      .flatMap(segmentKeywordField)
      .map((item) => item.replace(/\s+/g, " ").trim())
      .filter((item) => item.length > 1)
      .filter((item) => !/^introduction$/i.test(item)),
  );
}

export function normalizeHeaderPubnum(value: string | undefined, rawText: string): string | undefined {
  const cleaned = value?.replace(/\s+/g, " ").trim();
  if (cleaned) return cleaned;
  const matches = Array.from(new Set(Array.from(rawText.matchAll(HEADER_DOI_RE), (match) => trimTrailingIdentifierPunctuation(match[0]))));
  if (matches.length === 1) return matches[0];
  return undefined;
}

export function applyHeaderConsistencyCorrection(metadata: AssembledHeaderMetadata): AssembledHeaderMetadata {
  const titleNorm = normalizeComparableText(metadata.title);
  const authorNorms = new Set(metadata.authors.map(normalizeComparableText).filter(Boolean));
  const affiliationNorms = new Set(metadata.affiliations.map(normalizeComparableText).filter(Boolean));
  const abstractNorm = normalizeComparableText(metadata.abstractText);
  const cleanLooseField = (value: string | undefined, kind: "pubnum" | "meeting" | "group" | "submission" | "statement" | "date"): string | undefined => {
    if (!value?.trim()) return undefined;
    const cleaned = dehyphenizeInline(value).replace(/\s+/g, " ").trim();
    const normalized = normalizeComparableText(cleaned);
    if (!normalized) return undefined;
    if (normalized === titleNorm || normalized === abstractNorm || authorNorms.has(normalized) || affiliationNorms.has(normalized)) return undefined;
    if (looksLikeCitationBlob(cleaned)) return undefined;
    if (kind === "pubnum") {
      if (cleaned.length > 80 || /^(abstract|introduction|keywords?)\b/i.test(cleaned)) return undefined;
      if (!looksLikeIdentifierText(cleaned)) return undefined;
    }
    if (kind === "date" && (cleaned.length > 60 || /(abstract|introduction|university|department|laboratory|school|college)/i.test(cleaned))) {
      return undefined;
    }
    if ((kind === "meeting" || kind === "group" || kind === "submission" || kind === "statement") && cleaned.length > 500) {
      return undefined;
    }
    return cleaned;
  };
  let submission = cleanLooseField(metadata.submission, "submission");
  let publicationDate = cleanLooseField(metadata.publicationDate, "date");
  let submissionDate = cleanLooseField(metadata.submissionDate, "date");
  let downloadDate = cleanLooseField(metadata.downloadDate, "date");
  let serverDate = cleanLooseField(metadata.serverDate, "date");
  let pubnum = cleanLooseField(metadata.pubnum, "pubnum");
  let meeting = cleanLooseField(metadata.meeting, "meeting");
  let group = cleanLooseField(metadata.group, "group");
  const availability = cleanLooseField(metadata.availability, "statement");
  const conflict = cleanLooseField(metadata.conflict, "statement");
  const contribution = cleanLooseField(metadata.contribution, "statement");
  const fundingNote = cleanLooseField(metadata.fundingNote, "statement");
  if (!submissionDate && submission && looksLikeDateText(submission)) {
    submissionDate = submission;
    submission = undefined;
  }
  if (!publicationDate && meeting && looksLikeDateText(meeting)) publicationDate = meeting;
  if (pubnum && looksLikeDateText(pubnum)) pubnum = undefined;
  if (!pubnum) {
    pubnum = extractIdentifierFromLooseFields([metadata.meeting, metadata.group, metadata.submission, metadata.keyword, ...metadata.keywords, metadata.abstractText]);
  }
  if (meeting && (looksLikeIdentifierText(meeting) || looksLikeCitationBlob(meeting))) {
    if (!pubnum && looksLikeIdentifierText(meeting)) pubnum = meeting;
    meeting = undefined;
  }
  if (group && (looksLikeIdentifierText(group) || looksLikeCitationBlob(group))) {
    if (!pubnum && looksLikeIdentifierText(group)) pubnum = group;
    group = undefined;
  }
  if (submission && looksLikeCitationBlob(submission)) submission = undefined;
  const keywords = dedupeStrings(
    metadata.keywords
      .map(cleanKeywordField)
      .flatMap(segmentKeywordField)
      .map((item) => item.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .filter((item) => {
        const normalized = normalizeComparableText(item);
        if (!normalized) return false;
        if (normalized === titleNorm || normalized === abstractNorm) return false;
        if (authorNorms.has(normalized) || affiliationNorms.has(normalized)) return false;
        if (looksLikeIdentifierText(item) || looksLikeCitationBlob(item) || looksLikeDateText(item)) return false;
        return item.length <= 120;
      }),
  );
  return { ...metadata, publicationDate, submissionDate, downloadDate, serverDate, pubnum, keywords, keyword: keywords.length > 0 ? keywords.join(", ") : undefined, submission, meeting, group, availability, conflict, contribution, fundingNote };
}

export async function normalizeDateField(parser: { parseText(value: string): Promise<ParsedDate | undefined> } | null, value: string | undefined): Promise<ParsedDate | undefined> {
  if (!value?.trim() || !parser) return undefined;
  try {
    return await parser.parseText(value);
  } catch {
    return undefined;
  }
}

export function normalizeStatementField(value: string | undefined, type: "availability" | "conflict" | "contribution" | "funding"): string | undefined {
  if (!value?.trim()) return undefined;
  let cleaned = dehyphenizeInline(value).replace(/\s+/g, " ").trim();
  const prefixes: Record<typeof type, RegExp[]> = {
    availability: [/^availability(?: statement)?\s*[:\-]\s*/i, /^data availability(?: statement)?\s*[:\-]\s*/i],
    conflict: [/^conflicts? of interest\s*[:\-]\s*/i, /^conflict(?: statement)?\s*[:\-]\s*/i],
    contribution: [/^author contributions?\s*[:\-]\s*/i, /^contributions?\s*[:\-]\s*/i],
    funding: [/^funding(?: statement)?\s*[:\-]\s*/i, /^acknowledg?ements?\s*[:\-]\s*/i],
  };
  for (const pattern of prefixes[type]) cleaned = cleaned.replace(pattern, "");
  return cleaned.trim() || undefined;
}

function cleanKeywordField(value: string): string {
  let result = dehyphenizeInline(value).replace(/\s+/g, " ").trim();
  const lower = result.toLowerCase();
  if (lower.startsWith("keywords")) result = result.slice(8);
  else if (lower.startsWith("key words") || lower.startsWith("mots clés") || lower.startsWith("mots cles")) result = result.slice(9);
  else if (lower.startsWith("mots clefs")) result = result.slice(10);
  result = result.trim();
  if (/^[:—-]/.test(result)) result = result.slice(1).trim();
  while (/^[,;:.]/.test(result)) result = result.slice(1).trim();
  if (/^[A-Za-z]\s+[A-Za-z]\s+[A-Za-z]/.test(result) && !/[,;:]/.test(result)) result = result.replace(/\s+/g, " ");
  return result;
}

function segmentKeywordField(value: string): string[] {
  if (!value) return [];
  let working = value.trim();
  if (!working) return [];
  if (/^Categories and Subject Descriptors/i.test(working)) {
    const start = working.search(/\bKeywords\b/i);
    if (start !== -1) {
      const first = cleanKeywordField(working.slice(0, start));
      const second = cleanKeywordField(working.slice(start + "Keywords".length));
      return [first, ...segmentKeywordField(second)].filter(Boolean);
    }
  }
  if (/^PACS(?: Numbers)?/i.test(working)) {
    working = working.replace(/^PACS(?: Numbers)?/i, "").trim();
    if (working.startsWith(":")) working = working.slice(1).trim();
  }
  const separators = [";", "■", "•", "ㆍ", "Á", "\n", ",", ".", ":", "/", "|"];
  for (const separator of separators) {
    const parts = working.split(separator).map((part) => part.trim()).filter(Boolean).map((part) => (part.startsWith(":") ? part.slice(1).trim() : part)).filter(Boolean);
    if (parts.length > 2) return parts;
  }
  return [working];
}

function extractIdentifierFromLooseFields(values: Array<string | undefined>): string | undefined {
  for (const value of values) {
    if (!value) continue;
    const doi = value.match(/10\.\d{4,9}\/\S+/i)?.[0];
    if (doi) return trimTrailingIdentifierPunctuation(doi);
    const arxiv = value.match(/\b(?:arxiv:)?(\d{4}\.\d{4,5}(?:v\d+)?)\b/i)?.[1];
    if (arxiv) return arxiv;
    const pmid = value.match(/\bPMID\s*:?\s*(\d{1,8})\b/i)?.[1];
    if (pmid) return `PMID:${pmid}`;
    const pmcid = value.match(/\bPMC(?:ID)?\s*:?\s*(\d{1,9})\b/i)?.[1];
    if (pmcid) return `PMC${pmcid}`;
  }
  return undefined;
}

function normalizeComparableText(value: string | undefined): string {
  if (!value) return "";
  return value.replace(/\s+/g, " ").replace(/[^\p{L}\p{N}\s]+/gu, " ").trim().toLowerCase();
}

function looksLikeIdentifierText(value: string): boolean {
  return /10\.\d{4,9}\/\S+/i.test(value) || /(?:arxiv:)?\d{4}\.\d{4,5}(?:v\d+)?/i.test(value) || /\bpmid\b/i.test(value) || /\bpmc\b/i.test(value) || /\bissn\b/i.test(value) || /\bisbn\b/i.test(value);
}

function looksLikeDateText(value: string): boolean {
  return /\b(19|20)\d{2}\b/.test(value) || /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b/i.test(value);
}

function looksLikeCitationBlob(value: string): boolean {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (!normalized) return false;
  if (normalized.length < 40) return false;
  if (/(https?:\/\/|www\.)/i.test(normalized) && /\b(19|20)\d{2}\b/.test(normalized)) return true;
  if (/\bet al\.?\b/i.test(normalized)) return true;
  if (/\b(in|proc\.?|proceedings|journal|conference|workshop)\b/i.test(normalized) && /\b(19|20)\d{2}\b/.test(normalized)) return true;
  if (/^[A-Z][A-Za-z'`.-]+(?:\s+[A-Z][A-Za-z'`.-]+){2,}.*\b(19|20)\d{2}\b/.test(normalized)) return true;
  return false;
}

function dehyphenizeInline(value: string): string {
  return value.replace(/([A-Za-z])-\s+([a-z])/g, "$1$2").replace(/\u00ad/g, "");
}

function trimTrailingIdentifierPunctuation(value: string): string {
  return value.replace(/[),.;:]+$/g, "");
}

export function dehyphenizeHeaderText(value: string): string {
  return dehyphenizeInline(value);
}
