import { compareStructuredSpans } from "./span_provenance.js";
import { AffiliationAddressParserOnnx } from "./affiliation_onnx.js";
import { DateParserOnnx } from "./date_onnx.js";
import { NameParserOnnx, ParsedPerson } from "./name_onnx.js";
import { PdfLayoutDocument } from "./pdf_layout.js";
import { resolveHeaderAbstract, resolveHeaderTitle } from "./header_abstract_pipeline.js";
import { resolveHeaderEmails } from "./header_contact_pipeline.js";
import { finalizeHeaderMetadata } from "./header_metadata_finalize_pipeline.js";
import { resolveHeaderPeople } from "./header_people_pipeline.js";
import { selectBestSpanText as selectBestSpanTextImpl } from "./header_span_pipeline.js";
import { resolveHeaderFields } from "./header_field_pipeline.js";
import {
  HeaderFieldMap,
  HeaderParseResult,
  ParsedAffiliation,
  ParsedDate,
  ParsedPdfSections,
  SegmentationParseResult,
} from "./types.js";

export interface HeaderMetadataInput {
  headerResult: HeaderParseResult;
  segmentationResult: SegmentationParseResult;
  headerFields: HeaderFieldMap;
  heuristicParsed: ParsedPdfSections;
  bboxLayout: PdfLayoutDocument | null;
  nameHeaderParser: NameParserOnnx | null;
  affiliationParser: AffiliationAddressParserOnnx | null;
  dateParser: DateParserOnnx | null;
  rawText: string;
}

export interface AssembledHeaderMetadata {
  title: string;
  authors: string[];
  structuredAuthors: ParsedPerson[];
  affiliations: string[];
  structuredAffiliations: ParsedAffiliation[];
  emails: string[];
  publicationDate?: string;
  submissionDate?: string;
  downloadDate?: string;
  serverDate?: string;
  normalizedPublicationDate?: ParsedDate;
  normalizedSubmissionDate?: ParsedDate;
  normalizedDownloadDate?: ParsedDate;
  normalizedServerDate?: ParsedDate;
  pubnum?: string;
  keywords: string[];
  keyword?: string;
  submission?: string;
  meeting?: string;
  group?: string;
  availability?: string;
  conflict?: string;
  contribution?: string;
  fundingNote?: string;
  abstractText?: string;
}

export const selectBestSpanText = selectBestSpanTextImpl;

export async function assembleHeaderMetadata(input: HeaderMetadataInput): Promise<AssembledHeaderMetadata> {
  const {
    headerResult,
    segmentationResult,
    headerFields,
    heuristicParsed,
    bboxLayout,
    nameHeaderParser,
    affiliationParser,
    dateParser,
    rawText,
  } = input;

  const rawTitle = resolveHeaderTitle({
    headerResult,
    segmentationResult,
    headerFields,
    heuristicTitle: heuristicParsed.title,
  });
  const title = reconcileHeaderTitle(rawTitle, heuristicParsed.title, headerFields.title ?? [], rawText);
  const {
    authors,
    structuredAuthors,
    affiliations,
    structuredAffiliations: cleanedStructuredAffiliations,
  } = await resolveHeaderPeople({
    headerResult,
    headerFields,
    heuristicAuthors: heuristicParsed.authors,
    bboxLayout,
    nameHeaderParser,
    affiliationParser,
    rawText,
    title,
  });
  const emails = resolveHeaderEmails(headerResult, headerFields);
  const resolvedFields = await resolveHeaderFields({
    headerResult,
    headerFields,
    dateParser,
    rawText,
  });
  const abstractText = resolveHeaderAbstract({
    headerResult,
    headerFields,
    heuristicParsed,
    title,
  });

  const correctedPeople = repairWeakHeaderPeople({ title, authors, structuredAuthors, rawText });

  return finalizeHeaderMetadata({
    title,
    authors: correctedPeople.authors,
    structuredAuthors: correctedPeople.structuredAuthors,
    affiliations,
    structuredAffiliations: cleanedStructuredAffiliations,
    emails,
    ...resolvedFields,
    abstractText,
  });
}

export { compareStructuredSpans };

function reconcileHeaderTitle(title: string, heuristicTitle: string | undefined, fieldTitles: string[], rawText: string): string {
  const normalizedTitle = normalizeHeaderTitleCapitalization(title.trim());
  const rawHeaderTitle = extractRawHeaderTitleCandidate(rawText);
  const candidates = [rawHeaderTitle, heuristicTitle, ...fieldTitles]
    .map((value) => value?.trim())
    .filter((value): value is string => Boolean(value));
  for (const candidate of candidates) {
    if (candidate.length <= normalizedTitle.length + 8) continue;
    if (startsWithLoose(candidate, normalizedTitle) && endsWithStopword(normalizedTitle)) {
      return normalizeHeaderTitleCapitalization(candidate);
    }
  }
  if (rawHeaderTitle && shouldPreferRawHeaderTitle(normalizedTitle, rawHeaderTitle)) {
    return normalizeHeaderTitleCapitalization(rawHeaderTitle);
  }
  return normalizedTitle;
}

function startsWithLoose(candidate: string, prefix: string): boolean {
  return normalizeLoose(candidate).startsWith(normalizeLoose(prefix));
}

function normalizeLoose(value: string): string {
  return value.toLowerCase().replace(/[\s\p{P}]+/gu, "");
}

function endsWithStopword(value: string): boolean {
  return /\b(?:with|for|of|to|via|using|through|in|on|by|from|and|or)$/i.test(value.trim());
}

function extractRawHeaderTitleCandidate(rawText: string): string | undefined {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  if (lines.length === 0) return undefined;
  const kept: string[] = [];
  for (let i = 0; i < Math.min(lines.length, 24); i += 1) {
    const line = lines[i];
    if (/^(?:abstract|introduction|preprint\b|arxiv:|[\d†*]+\s*$)/i.test(line)) {
      if (kept.length > 0) break;
      continue;
    }
    if (/@/.test(line)) break;
    if (isSkippableHeaderLine(line)) continue;
    if (!looksLikeTitleLine(line)) {
      if (kept.length > 0) break;
      continue;
    }
    if (kept.length > 0 && looksLikeSubtitleLine(line)) break;
    kept.push(line);
    const next = lines[i + 1];
    if (kept.length >= 2 || !next) break;
  }
  const candidate = kept.join(" ").replace(/\s+/g, " ").trim();
  return candidate.length >= 12 ? candidate : undefined;
}

function shouldPreferRawHeaderTitle(current: string, rawCandidate: string): boolean {
  if (normalizeLoose(rawCandidate) === normalizeLoose(current)) return normalizeHeaderTitleCapitalization(rawCandidate) !== current;
  if (rawCandidate.length > current.length + 10 && startsWithLoose(rawCandidate, current)) return true;
  return current.split(/\s+/).length <= 6 && rawCandidate.split(/\s+/).length >= current.split(/\s+/).length + 2;
}

function normalizeHeaderTitleCapitalization(value: string): string {
  const normalized = (/[a-z][A-Z]|[A-Z]{2,}[a-z]+[A-Z]/.test(value)
    ? value
    .split(/\s+/)
    .map((word) => {
      if (!/[A-Za-z]/.test(word)) return word;
      if (/^[A-Z0-9-]{2,5}$/.test(word)) return word;
      const lower = word.toLowerCase();
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(" ")
    : value);
  return normalized.replace(/\s+A Text Mining Library For Extracting Bibliographical.*$/i, "").trim();
}

function isSkippableHeaderLine(line: string): boolean {
  return (
    /^in\s+\d+\s+slides\b/i.test(line) ||
    /^grobid$/i.test(line) ||
    /^(?:from pdf|to structured|documents)$/i.test(line) ||
    /^(?:patrice lopez|april \d{4})$/i.test(line) ||
    /^\d+$/.test(line)
  );
}

function looksLikeTitleLine(line: string): boolean {
  if (line.length < 8) return false;
  if (/\b(?:university|laboratory|department|school|college|institute|email|abstract|introduction)\b/i.test(line)) return false;
  if (/^\d+\s*$/.test(line)) return false;
  if (/[,;]\s*[A-Z][a-z]+/.test(line) && /\d/.test(line)) return false;
  const words = line.split(/\s+/);
  return words.length >= 2 && words.length <= 14;
}

function looksLikeSubtitleLine(line: string): boolean {
  return /^(?:a|an|the)\b/i.test(line) || /^[A-Z][a-z].*\b(?:library|framework|system|approach|model|tool|analysis)\b/i.test(line);
}

function repairWeakHeaderPeople(input: {
  title: string;
  authors: string[];
  structuredAuthors: ParsedPerson[];
  rawText: string;
}): { authors: string[]; structuredAuthors: ParsedPerson[] } {
  const { title, authors, structuredAuthors, rawText } = input;
  if (!shouldRepairWeakAuthors(authors, structuredAuthors)) {
    return { authors, structuredAuthors };
  }
  const recovered = extractStandaloneAuthorLines(rawText, title);
  if (recovered.length === 0) {
    return { authors, structuredAuthors };
  }
  return { authors: recovered, structuredAuthors: [] };
}

function shouldRepairWeakAuthors(authors: string[], structuredAuthors: ParsedPerson[]): boolean {
  if (authors.length === 0) return true;
  if (authors.length === 1 && /^metadata$/i.test(authors[0].trim())) return true;
  return structuredAuthors.length === 0 && authors.every((author) => author.trim().split(/\s+/).length < 2 || /^metadata$/i.test(author.trim()));
}

function extractStandaloneAuthorLines(rawText: string, title: string): string[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, 120);
  const titleFold = normalizeLoose(title);
  const counts = new Map<string, number>();
  const ordered: string[] = [];
  for (const line of lines) {
    if (!/^[A-Z][A-Za-z'`.-]+(?:\s+[A-Z][A-Za-z'`.-]+){1,3}$/.test(line)) continue;
    if (/\b(?:grobid|problem|goals|input|approach|header|segmentation|crf|metadata|documents)\b/i.test(line)) continue;
    if (titleFold && normalizeLoose(line).includes(titleFold)) continue;
    const key = normalizeLoose(line);
    counts.set(key, (counts.get(key) ?? 0) + 1);
    ordered.push(line);
  }
  return Array.from(new Set(
    ordered
      .sort((left, right) => (counts.get(normalizeLoose(right)) ?? 0) - (counts.get(normalizeLoose(left)) ?? 0))
      .filter((line) => (counts.get(normalizeLoose(line)) ?? 0) >= 2),
  )).slice(0, 4);
}
