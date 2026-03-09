import { ParsedFunding, ParsedPdfSections } from "./types.js";
import { renderStructuredFulltextBody } from "./fulltext_body_render_pipeline.js";
import { renderFulltextBackMatter as renderBackMatterXml, renderFundingFunderTitleEntries as renderFundingTitles } from "./fulltext_back_render_pipeline.js";

export function renderFulltextBody(
  parsed: ParsedPdfSections,
  opts: { includeRawCitations: boolean; segmentSentences: boolean; generateIDs: boolean },
): string {
  return renderStructuredFulltextBody(parsed, opts);
}

export function renderFulltextBackMatter(parsed: ParsedPdfSections): string {
  return renderBackMatterXml(parsed);
}

export function renderFundingFunderTitleEntries(items: ParsedFunding[]): string {
  return renderFundingTitles(items);
}
