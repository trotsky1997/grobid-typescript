import { PatentCitationFeatureGenerator } from "./patent_features.js";
import { ParsedPatentCitation, StructuredSpan } from "./types.js";
import { SequenceLabelingModel } from "./sequence_runtime.js";
import { startsEntity } from "./wapiti_runtime.js";

export class PatentCitationParserOnnx {
  constructor(
    readonly model: SequenceLabelingModel,
    readonly featureGenerator: PatentCitationFeatureGenerator,
  ) {}

  async parseTextDetailed(text: string): Promise<ParsedPatentCitation> {
    const built = await this.featureGenerator.buildConcreteFeatures(text, this.model.metadata);
    const labeled = await this.model.labelTokensDetailed(built.tokens, built.rawFeaturesByToken, built.featureColumnsByToken);
    const spans = collectPatentSpans(labeled);
    const patents = spans.filter((span) => span.label === "<refPatent>").map((span) => span.text);
    return {
      raw: text.trim(),
      patents,
      normalizedPatents: patents.map(normalizePatentCitation).filter((item) => item.normalizedId || item.number || item.authority),
      npl: spans.filter((span) => span.label === "<refNPL>").map((span) => span.text),
      spans,
    };
  }
}

function collectPatentSpans(
  labeledTokens: Awaited<ReturnType<SequenceLabelingModel["labelTokensDetailed"]>>,
): StructuredSpan[] {
  const spans: StructuredSpan[] = [];
  let currentLabel: string | null = null;
  let currentStart = -1;
  let currentEnd = -1;
  let parts: string[] = [];
  let scores: number[] = [];

  const flush = (): void => {
    if (!currentLabel || parts.length === 0) {
      currentLabel = null;
      currentStart = -1;
      currentEnd = -1;
      parts = [];
      scores = [];
      return;
    }
    spans.push({
      label: currentLabel,
      text: normalize(parts),
      tokenStart: currentStart,
      tokenEnd: currentEnd,
      confidence: scores.length > 0 ? scores.reduce((sum, value) => sum + value, 0) / scores.length : 0,
      source: "model",
    });
    currentLabel = null;
    currentStart = -1;
    currentEnd = -1;
    parts = [];
    scores = [];
  };

  for (const item of labeledTokens) {
    if (item.plainLabel === "<other>") {
      flush();
      continue;
    }
    if (startsEntity(item.label, currentLabel) || (currentLabel && currentLabel !== item.plainLabel)) {
      flush();
    }
    if (!currentLabel) {
      currentLabel = item.plainLabel;
      currentStart = item.index;
    }
    currentEnd = item.index;
    parts.push(item.token);
    scores.push(item.confidence);
  }
  flush();
  return spans;
}

function normalize(parts: string[]): string {
  return parts.join(" ").replace(/\s+([,.;:!?])/g, "$1").replace(/\s+/g, " ").trim();
}

function normalizePatentCitation(raw: string) {
  const compact = raw.replace(/\s+/g, " ").trim();
  const upper = compact.toUpperCase();
  const documentType = inferPatentDocumentType(upper);
  const authorityMatch = /\b(PCT|WO|US|EP|JP|KR|CN|DE|FR|GB|EU)\b/.exec(upper);
  const numberMatch = upper.match(/\b(?:PCT\/)?([A-Z]?\d[\d,./ -]{4,}\d)\b/);
  const kindMatch = upper.match(/\b([A-H]\d?)\b/);
  const authority = authorityMatch?.[1]?.toUpperCase();
  const number = numberMatch?.[1]?.replace(/[^\dA-Z]/g, "").toUpperCase();
  const kindCode = kindMatch?.[1]?.toUpperCase();
  const normalizedAuthority = authority === "PCT" ? "WO" : authority;
  if (!normalizedAuthority && !number) {
    return { raw: compact, documentType };
  }
  const normalizedId = `${normalizedAuthority ?? ""}${number ?? ""}${kindCode ?? ""}` || undefined;
  return {
    raw: compact,
    authority: normalizedAuthority,
    number,
    kindCode,
    documentType,
    normalizedId,
  };
}

function inferPatentDocumentType(text: string): "application" | "publication" | "patent" {
  if (/\b(?:APPLICATION|APPL\.?|A1|A2|A9)\b/.test(text)) {
    return "application";
  }
  if (/\b(?:PUBLICATION|PUBLISHED|B1|B2|C1|C2)\b/.test(text)) {
    return "publication";
  }
  return "patent";
}
