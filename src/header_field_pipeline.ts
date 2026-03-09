import { DateParserOnnx } from "./date_onnx.js";
import { HeaderFieldMap, HeaderParseResult, ParsedDate } from "./types.js";
import {
  normalizeDateField,
  normalizeHeaderPubnum,
  normalizeKeywords,
  normalizeStatementField,
} from "./header_correction_pipeline.js";
import { selectBestSpanText, selectSpanTexts } from "./header_span_pipeline.js";
import { firstNonEmpty } from "./header_text_pipeline.js";

export interface ResolvedHeaderFields {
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
}

export async function resolveHeaderFields(input: {
  headerResult: HeaderParseResult;
  headerFields: HeaderFieldMap;
  dateParser: DateParserOnnx | null;
  rawText: string;
}): Promise<ResolvedHeaderFields> {
  const { headerResult, headerFields, dateParser, rawText } = input;

  const publicationDate = firstNonEmpty(headerFields.date) ?? selectBestSpanText(headerResult.spans, ["date"], 0.01);
  const submissionDate = firstNonEmpty(headerFields.submission) ?? selectBestSpanText(headerResult.spans, ["submission"], 0.01);
  const downloadDate = firstNonEmpty(headerFields["date-download"]) ?? selectBestSpanText(headerResult.spans, ["date-download"], 0.01);
  const serverDate = firstNonEmpty(headerFields["date-server"]) ?? selectBestSpanText(headerResult.spans, ["date-server"], 0.01);
  const normalizedPublicationDate = await normalizeDateField(dateParser, publicationDate);
  const normalizedSubmissionDate = await normalizeDateField(dateParser, submissionDate);
  const normalizedDownloadDate = await normalizeDateField(dateParser, downloadDate);
  const normalizedServerDate = await normalizeDateField(dateParser, serverDate);
  const keywords = normalizeKeywords(
    selectSpanTexts(headerResult.spans, ["keyword"], 0.01).length > 0
      ? selectSpanTexts(headerResult.spans, ["keyword"], 0.01)
      : (headerFields.keyword ?? []),
  );
  const keyword = keywords.length > 0 ? keywords.join(", ") : undefined;
  const pubnum = normalizeHeaderPubnum(
    firstNonEmpty(headerFields.pubnum) ?? selectBestSpanText(headerResult.spans, ["pubnum"], 0.01),
    rawText,
  );
  const submission = firstNonEmpty(headerFields.submission) ?? selectBestSpanText(headerResult.spans, ["submission"], 0.01);
  const meeting = firstNonEmpty(headerFields.meeting) ?? selectBestSpanText(headerResult.spans, ["meeting"], 0.01);
  const group = firstNonEmpty(headerFields.group) ?? selectBestSpanText(headerResult.spans, ["group"], 0.01);
  const availability = normalizeStatementField(
    firstNonEmpty(headerFields.availability) ?? selectBestSpanText(headerResult.spans, ["availability"], 0.01),
    "availability",
  );
  const conflict = normalizeStatementField(
    firstNonEmpty(headerFields.conflict) ?? selectBestSpanText(headerResult.spans, ["conflict"], 0.01),
    "conflict",
  );
  const contribution = normalizeStatementField(
    firstNonEmpty(headerFields.contribution) ?? selectBestSpanText(headerResult.spans, ["contribution"], 0.01),
    "contribution",
  );
  const fundingNote = normalizeStatementField(
    firstNonEmpty(headerFields.funding) ?? selectBestSpanText(headerResult.spans, ["funding"], 0.01),
    "funding",
  );

  return {
    publicationDate,
    submissionDate,
    downloadDate,
    serverDate,
    normalizedPublicationDate,
    normalizedSubmissionDate,
    normalizedDownloadDate,
    normalizedServerDate,
    pubnum,
    keywords,
    keyword,
    submission,
    meeting,
    group,
    availability,
    conflict,
    contribution,
    fundingNote,
  };
}
