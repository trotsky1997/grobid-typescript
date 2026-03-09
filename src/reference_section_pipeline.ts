import { SequenceItemOrigin, StructuredSpan } from "./types.js";
import { compareStructuredSpans } from "./span_provenance.js";

export function selectSectionCandidateFromSpans(
  spans: StructuredSpan[],
  keys: string[],
  shouldRejectReferencesText: (text: string) => boolean,
): { text: string; lineOrigins: SequenceItemOrigin[] } | undefined {
  const selected = selectSectionSpans(spans, keys, shouldRejectReferencesText);
  if (selected.length === 0) return undefined;

  const lines: string[] = [];
  const lineOrigins: SequenceItemOrigin[] = [];
  for (const span of selected) {
    const spanLines = span.text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    for (const line of spanLines) {
      lines.push(line);
      lineOrigins.push({
        pageIndex: span.pageIndex,
        blockIndex: span.blockIndex,
        lineIndex: span.lineIndex,
        columnIndex: span.columnIndex,
        bbox: span.bbox,
      });
    }
  }

  const text = lines.join("\n").trim();
  return text ? { text, lineOrigins } : undefined;
}

function selectSectionSpans(
  spans: StructuredSpan[],
  keys: string[],
  shouldRejectReferencesText: (text: string) => boolean,
): StructuredSpan[] {
  const normalizedKeys = new Set(keys.map((key) => key.toLowerCase()));
  let selected = spans
    .filter((span) => normalizedKeys.has(span.label.replace(/^<|>$/g, "").toLowerCase()))
    .sort(compareStructuredSpans);

  if (normalizedKeys.has("body")) {
    const firstIntroIndex = selected.findIndex((span) => /(?:^|\n)(?:\d+\.?\s+)?Introduction\b/i.test(span.text));
    if (firstIntroIndex > 0) selected = selected.slice(firstIntroIndex);
  }

  return selected.filter((span) => keepStructuredSectionSpan(span, shouldRejectReferencesText));
}

function keepStructuredSectionSpan(
  span: StructuredSpan,
  shouldRejectReferencesText: (text: string) => boolean,
): boolean {
  const key = span.label.replace(/^<|>$/g, "").toLowerCase();
  const text = span.text.trim();
  if (!text) return false;
  if (key === "references") return !shouldRejectReferencesText(text);
  if (key !== "body") return true;
  if (/^(figure|table)\s+\d+[:.]/i.test(text) || /\bFigure\s+\d+:\s+/i.test(text)) return false;
  if (
    span.pageIndex === 0 &&
    span.columnIndex === 1 &&
    (/\bcorresponding author\b/i.test(text) ||
      /\b(university|institute|department|laboratory|lab|school|center|centre|college|faculty|hospital)\b/i.test(text) ||
      /^[A-Z][A-Za-z'`.-]+(?:\s+[A-Z][A-Za-z'`.-]+){2,}(?:\n[A-Z][A-Za-z'`.-]+(?:\s+[A-Z][A-Za-z'`.-]+){1,})*/.test(text) ||
      /^figure\s+\d+[:.]/i.test(text))
  ) {
    return false;
  }
  return true;
}
