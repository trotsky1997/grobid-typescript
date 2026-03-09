import { compareStructuredSpans } from "./span_provenance.js";
import { StructuredSpan } from "./types.js";

export function selectSectionSpans(spans: StructuredSpan[], keys: string[]): StructuredSpan[] {
  const normalizedKeys = new Set(keys.map((key) => key.toLowerCase()));
  return spans.filter((span) => normalizedKeys.has(span.label.replace(/^<|>$/g, "").toLowerCase())).sort(compareStructuredSpans);
}

export function selectSpanTexts(spans: StructuredSpan[], keys: string[], minConfidence = 0): string[] {
  return dedupeStrings(
    selectSectionSpans(spans, keys)
      .filter((span) => span.confidence >= minConfidence)
      .map((span) => span.text)
      .filter(Boolean),
  );
}

export function selectBestSpanText(spans: StructuredSpan[], keys: string[], minConfidence = 0): string | undefined {
  const ranked = selectSectionSpans(spans, keys)
    .filter((span) => span.confidence >= minConfidence)
    .sort((a, b) => b.confidence - a.confidence || compareStructuredSpans(a, b));
  return ranked[0]?.text.trim() || undefined;
}

export function dedupeStrings(values: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const normalized = value.replace(/\s+/g, " ").trim();
    if (!normalized) continue;
    const key = normalized.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(normalized);
  }
  return out;
}
