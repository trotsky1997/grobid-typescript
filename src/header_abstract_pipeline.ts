import { HeaderFieldMap, HeaderParseResult, ParsedPdfSections, SegmentationParseResult } from "./types.js";
import { selectBestSpanText } from "./header_span_pipeline.js";
import { chooseAbstractText, chooseTitleText, firstNonEmpty } from "./header_text_pipeline.js";

export function resolveHeaderTitle(input: {
  headerResult: HeaderParseResult;
  segmentationResult: SegmentationParseResult;
  headerFields: HeaderFieldMap;
  heuristicTitle: string;
}): string {
  return chooseTitleText(input.headerResult, input.segmentationResult, input.headerFields, input.heuristicTitle);
}

export function resolveHeaderAbstract(input: {
  headerResult: HeaderParseResult;
  headerFields: HeaderFieldMap;
  heuristicParsed: ParsedPdfSections;
  title: string;
}): string | undefined {
  return chooseAbstractText(
    selectBestSpanText(input.headerResult.spans, ["abstract"], 0.05) ?? firstNonEmpty(input.headerFields.abstract),
    input.heuristicParsed.abstractText,
    input.title,
  );
}
