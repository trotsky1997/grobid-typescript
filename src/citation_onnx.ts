import { ParsedCitation, StructuredSpan } from "./types.js";
import { SequenceLabelingModel } from "./sequence_runtime.js";
import { CitationFeatureGenerator } from "./citation_features.js";
import { DateParserOnnx } from "./date_onnx.js";
import { NameParserOnnx } from "./name_onnx.js";
import {
  cleanupRecoveredTitle,
  countContributorSurnameHits,
  inferTitleFromNarrativeText,
  normalizeParsedCitation,
  sameFold,
  stripUrlArtifactsFromTitle,
} from "./citation_correction_pipeline.js";
import { normalizeDateFallback } from "./citation_date_fallback_pipeline.js";
import { parseCitationPeople } from "./citation_people_pipeline.js";
import {
  cleanupInstitutionAfterTitleSynthesis,
  collectCitationSpans,
  firstSpan,
  joinSpans,
  longestSpan,
  shouldReplaceRecoveredTitle,
  synthesizeTitleFromTech,
  trimCitationLead,
} from "./citation_span_pipeline.js";

export class CitationParserOnnx {
  constructor(
    readonly model: SequenceLabelingModel,
    readonly featureGenerator: CitationFeatureGenerator,
    readonly nameCitationParser?: NameParserOnnx,
    readonly dateParser?: DateParserOnnx,
  ) {}

  async parseTextDetailed(text: string): Promise<ParsedCitation> {
    const cleaned = trimCitationLead(text);
    const built = await this.featureGenerator.buildConcreteFeatures(cleaned, this.model.metadata);
    const labeled = await this.model.labelTokensDetailed(
      built.tokens,
      built.rawFeaturesByToken,
      built.featureColumnsByToken,
    );
    const spans = collectCitationSpans(labeled);
    const authors = await parseCitationPeople(
      this.nameCitationParser,
      spans.filter((span) => span.label === "<author>").map((span) => span.text),
    );
    const editors = await parseCitationPeople(
      this.nameCitationParser,
      spans.filter((span) => span.label === "<editor>").map((span) => span.text),
    );
    const publicationDate = firstSpan(spans, "<date>");
    const tech = firstSpan(spans, "<tech>");
    const rawInstitution = firstSpan(spans, "<institution>");
    const synthesizedTitle = synthesizeTitleFromTech(rawInstitution, tech);
    const parsed: ParsedCitation = {
      raw: cleaned,
      authors,
      editors,
      title: longestSpan(spans, "<title>") ?? synthesizedTitle,
      journal: longestSpan(spans, "<journal>"),
      booktitle: longestSpan(spans, "<booktitle>"),
      series: longestSpan(spans, "<series>"),
      publisher: firstSpan(spans, "<publisher>"),
      institution: synthesizedTitle ? cleanupInstitutionAfterTitleSynthesis(rawInstitution) : rawInstitution,
      location: joinSpans(spans, "<location>"),
      publicationDate,
      normalizedDate:
        publicationDate && this.dateParser
          ? await this.dateParser.parseText(publicationDate)
          : normalizeDateFallback(publicationDate),
      pages: firstSpan(spans, "<pages>"),
      volume: firstSpan(spans, "<volume>"),
      issue: firstSpan(spans, "<issue>"),
      pubnum: firstSpan(spans, "<pubnum>"),
      doi: undefined,
      arxiv: undefined,
      pmid: undefined,
      pmcid: undefined,
      isbn: undefined,
      issn: undefined,
      web: firstSpan(spans, "<web>"),
      event: firstSpan(spans, "<event>"),
      collaboration: firstSpan(spans, "<collaboration>"),
      note: joinSpans(spans, "<note>"),
      spans,
    };
    const normalized = normalizeParsedCitation(parsed);
    const strongestTitleSpan = cleanupRecoveredTitle(stripUrlArtifactsFromTitle(longestSpan(spans, "<title>")));
    const strongestNoteTitle = spans
      .filter((span) => span.label === "<note>")
      .map((span) => inferTitleFromNarrativeText(span.text, normalized.authors, normalized.editors))
      .find(Boolean);
    if (
      strongestTitleSpan &&
      shouldReplaceRecoveredTitle(
        normalized.title,
        strongestTitleSpan,
        normalized.authors,
        normalized.editors,
        normalized.institution,
        normalized.publisher,
        sameFold,
        countContributorSurnameHits,
      )
    ) {
      normalized.title = strongestTitleSpan;
    } else if (
      strongestNoteTitle &&
      shouldReplaceRecoveredTitle(
        normalized.title,
        strongestNoteTitle,
        normalized.authors,
        normalized.editors,
        normalized.institution,
        normalized.publisher,
        sameFold,
        countContributorSurnameHits,
      )
    ) {
      normalized.title = strongestNoteTitle;
    }
    return normalized;
  }
}
