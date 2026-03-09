import { NameParserOnnx, ParsedPerson, personsToAuthorStrings } from "./name_onnx.js";
import { PdfLayoutDocument } from "./pdf_layout.js";
import { HeaderParseResult, StructuredSpan } from "./types.js";
import { dedupeStrings, selectSectionSpans } from "./header_span_pipeline.js";

export async function parseStructuredAuthorsWithModel(parser: NameParserOnnx, authorCandidates: string[]): Promise<ParsedPerson[]> {
  const parsed = await Promise.all(
    authorCandidates.map((candidate) => candidate.trim()).filter(Boolean).map((candidate) => parser.parseTextDetailed(candidate)),
  );
  const persons = parsed.flatMap((result) => result.persons);
  return dedupeParsedPersons(persons);
}

export function extractAuthorCandidatesFromRawHeader(rawText: string, title: string): string[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, 80);
  const titleFold = normalizeLoose(title);
  const counts = new Map<string, number>();
  const ordered: string[] = [];
  for (const line of lines) {
    if (!looksLikeStandaloneAuthorLine(line)) continue;
    if (titleFold && normalizeLoose(line).includes(titleFold)) continue;
    ordered.push(line);
    const key = normalizeLoose(line);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const ranked = dedupeStrings(
    ordered
      .sort((left, right) => (counts.get(normalizeLoose(right)) ?? 0) - (counts.get(normalizeLoose(left)) ?? 0))
      .filter((line) => (counts.get(normalizeLoose(line)) ?? 0) >= 1),
  );
  return ranked.slice(0, 6);
}

export function shouldUseHeaderLayoutAuthorFallback(authors: string[], headerResult: HeaderParseResult): boolean {
  if (authors.length === 0) return true;
  if (authors.length === 1) {
    const addressOrAffiliationCount = selectSectionSpans(headerResult.spans, ["address", "affiliation"]).length;
    if (addressOrAffiliationCount >= 2) return true;
  }
  return authors.some((author) => looksLikeNonAuthorName(author));
}

export function extractAuthorCandidatesFromHeaderLayout(
  layout: PdfLayoutDocument,
  titleSpans: StructuredSpan[],
  abstractSpans: StructuredSpan[],
): string[] {
  const page = layout.pages[0];
  if (!page) return [];
  const titleEndLine = Math.max(
    ...titleSpans.filter((span) => span.pageIndex === 0 && span.lineEndIndex !== undefined).map((span) => span.lineEndIndex as number),
    0,
  );
  const abstractStartLine = Math.min(
    ...abstractSpans.filter((span) => span.pageIndex === 0 && span.lineIndex !== undefined).map((span) => span.lineIndex as number),
    Number.POSITIVE_INFINITY,
  );
  const lines = page.lines
    .filter((line) => line.pageIndex === 0)
    .filter((line) => line.lineIndexInPage > titleEndLine)
    .filter((line) => abstractStartLine === Number.POSITIVE_INFINITY || line.lineIndexInPage < abstractStartLine)
    .map((line) => line.text.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .filter((line) => !/\b(university|institute|department|laboratory|school|college|researcher|hong kong|shanghai|stanford|fudan)\b/i.test(line))
    .filter((line) => !/@|https?:\/\/|www\./i.test(line))
    .filter((line) => !/^(abstract|introduction)$/i.test(line));
  const authorLikeLines = lines.filter((line) => /[*†‡0-9]/.test(line) || /,/.test(line));
  return dedupeStrings((authorLikeLines.length > 0 ? authorLikeLines : lines).flatMap((line) => splitAuthorCandidateLine(line)).filter((candidate) => !looksLikeNonAuthorName(candidate)));
}

function dedupeParsedPersons(persons: ParsedPerson[]): ParsedPerson[] {
  const seen = new Set<string>();
  const result: ParsedPerson[] = [];
  for (const person of persons) {
    const raw = personsToAuthorStrings([person])[0] ?? person.raw ?? "";
    const normalized = raw.replace(/\s+/g, " ").trim();
    if (!normalized) continue;
    const key = `${normalized.toLowerCase()}|${person.markers.map((marker) => marker.trim().toLowerCase()).filter(Boolean).sort().join(",")}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(person);
  }
  return result;
}

export function looksLikeNonAuthorName(text: string): boolean {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return true;
  if (/\b(university|institute|department|laboratory|framework|reasoning|search|algorithm|model|segmentation|metadata)\b/i.test(normalized)) return true;
  if (/\bCRF\b/i.test(normalized)) return true;
  const words = normalized.split(/\s+/);
  if (words.length < 2 || words.length > 6) return true;
  const capitalizedWords = words.filter((word) => /^[A-Z][A-Za-z'`.-]*$/.test(word)).length;
  return capitalizedWords < Math.max(2, words.length - 1);
}

function looksLikeStandaloneAuthorLine(text: string): boolean {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return false;
  if (/@|\b(?:abstract|introduction|problem|goals|input|approach|grobid|from pdf|to structured|documents)\b/i.test(normalized)) return false;
  if (/\b(?:university|institute|department|laboratory|school|college|hong kong|shanghai|stanford|fudan)\b/i.test(normalized)) return false;
  if (/\b(?:19|20)\d{2}\b/.test(normalized)) return false;
  const words = normalized.split(/\s+/);
  if (words.length < 2 || words.length > 4) return false;
  return words.every((word) => /^[A-Z][A-Za-z'`.-]*$/.test(word));
}

function normalizeLoose(value: string): string {
  return value.toLowerCase().replace(/[\s\p{P}]+/gu, "");
}

function splitAuthorCandidateLine(line: string): string[] {
  const normalized = line.replace(/\s+/g, " ").replace(/[∗*†‡]+/g, " ").replace(/(?<=[A-Za-z])\d+(?:,\d+)*/g, " ").replace(/\s+/g, " ").trim();
  if (!normalized) return [];
  const split = normalized.split(/,(?=\s*[A-Z])|\band\b/i).map((item) => item.trim()).filter((item) => item.split(/\s+/).length >= 2);
  return dedupeStrings([normalized, ...split]);
}
