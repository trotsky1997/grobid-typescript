import { AffiliationAddressParserOnnx } from "./affiliation_onnx.js";
import { NameParserOnnx, ParsedPerson, personsToAuthorStrings } from "./name_onnx.js";
import { PdfLayoutDocument } from "./pdf_layout.js";
import { flattenAffiliationStrings, normalizeStructuredAffiliations, splitRawAffiliationCandidates } from "./header_affiliation_pipeline.js";
import { extractAuthorCandidatesFromHeaderLayout, extractAuthorCandidatesFromRawHeader, looksLikeNonAuthorName, parseStructuredAuthorsWithModel, shouldUseHeaderLayoutAuthorFallback } from "./header_author_pipeline.js";
import { dedupeStrings, selectSectionSpans, selectSpanTexts } from "./header_span_pipeline.js";
import { HeaderFieldMap, HeaderParseResult, ParsedAffiliation } from "./types.js";

export interface ResolvedHeaderPeople {
  authors: string[];
  structuredAuthors: ParsedPerson[];
  affiliations: string[];
  structuredAffiliations: ParsedAffiliation[];
}

export async function resolveHeaderPeople(input: {
  headerResult: HeaderParseResult;
  headerFields: HeaderFieldMap;
  heuristicAuthors: string[];
  bboxLayout: PdfLayoutDocument | null;
  nameHeaderParser: NameParserOnnx | null;
  affiliationParser: AffiliationAddressParserOnnx | null;
  rawText?: string;
  title?: string;
}): Promise<ResolvedHeaderPeople> {
  const {
    headerResult,
    headerFields,
    heuristicAuthors,
    bboxLayout,
    nameHeaderParser,
    affiliationParser,
    rawText,
    title,
  } = input;

  let rawAuthorCandidates = dedupeStrings(
    selectSpanTexts(headerResult.spans, ["author"], 0.01).length > 0
      ? selectSpanTexts(headerResult.spans, ["author"], 0.01)
      : (headerFields.author ?? heuristicAuthors),
  );
  let structuredAuthors = nameHeaderParser ? await parseStructuredAuthorsWithModel(nameHeaderParser, rawAuthorCandidates) : [];
  let authors = structuredAuthors.length > 0 ? dedupeStrings(personsToAuthorStrings(structuredAuthors)) : rawAuthorCandidates;

  if (bboxLayout && shouldUseHeaderLayoutAuthorFallback(authors, headerResult)) {
    const layoutAuthorCandidates = extractAuthorCandidatesFromHeaderLayout(
      bboxLayout,
      selectSectionSpans(headerResult.spans, ["title"]),
      selectSectionSpans(headerResult.spans, ["abstract"]),
    );
    if (layoutAuthorCandidates.length > 0) {
      rawAuthorCandidates = layoutAuthorCandidates;
      structuredAuthors = nameHeaderParser ? await parseStructuredAuthorsWithModel(nameHeaderParser, rawAuthorCandidates) : [];
      authors = structuredAuthors.length > 0 ? dedupeStrings(personsToAuthorStrings(structuredAuthors)) : rawAuthorCandidates;
    }
  }

  if (shouldUseHeaderLayoutAuthorFallback(authors, headerResult) && rawText) {
    const rawHeaderCandidates = extractAuthorCandidatesFromRawHeader(rawText, title ?? "");
    if (rawHeaderCandidates.length > 0) {
      rawAuthorCandidates = rawHeaderCandidates;
      structuredAuthors = nameHeaderParser ? await parseStructuredAuthorsWithModel(nameHeaderParser, rawAuthorCandidates) : [];
      authors = structuredAuthors.length > 0 ? dedupeStrings(personsToAuthorStrings(structuredAuthors)) : rawAuthorCandidates;
    }
  }

  const rawAffiliationCandidates = dedupeStrings(
    splitRawAffiliationCandidates(
      selectSpanTexts(headerResult.spans, ["affiliation"], 0.01).length > 0
        ? selectSpanTexts(headerResult.spans, ["affiliation"], 0.01)
        : (headerFields.affiliation ?? []),
    ),
  );
  const structuredAffiliations = affiliationParser
    ? (await Promise.all(rawAffiliationCandidates.map((candidate) => affiliationParser.parseTextDetailed(candidate)))).flat()
    : rawAffiliationCandidates.map((candidate) => ({ raw: candidate, institutions: [], departments: [], laboratories: [], spans: [] } satisfies ParsedAffiliation));
  const cleanedStructuredAffiliations = normalizeStructuredAffiliations(structuredAffiliations, authors);
  const affiliations = dedupeStrings(flattenAffiliationStrings(cleanedStructuredAffiliations, rawAffiliationCandidates));
  const filteredAuthors = authors.filter((author) => !looksLikeNonAuthorName(author));
  const filteredStructuredAuthors = structuredAuthors.filter((person) => {
    const rendered = personsToAuthorStrings([person])[0] ?? person.raw ?? "";
    return !looksLikeNonAuthorName(rendered);
  });

  return {
    authors: filteredAuthors,
    structuredAuthors: filteredStructuredAuthors,
    affiliations,
    structuredAffiliations: cleanedStructuredAffiliations,
  };
}
