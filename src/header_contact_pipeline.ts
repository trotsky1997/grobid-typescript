import { HeaderFieldMap, HeaderParseResult } from "./types.js";
import { dedupeStrings, selectSpanTexts } from "./header_span_pipeline.js";

export function resolveHeaderEmails(headerResult: HeaderParseResult, headerFields: HeaderFieldMap): string[] {
  return dedupeStrings(
    selectSpanTexts(headerResult.spans, ["email"], 0.05).length > 0
      ? selectSpanTexts(headerResult.spans, ["email"], 0.05)
      : (headerFields.email ?? []),
  );
}
