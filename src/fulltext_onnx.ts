import { FulltextParseResult, ModelTokenLabel, SequenceItemOrigin, StructuredSpan } from "./types.js";
import { FulltextFeatureGenerator } from "./fulltext_features.js";
import { PdfLayoutDocument } from "./pdf_layout.js";
import { buildSpanProvenance, compareStructuredSpans } from "./span_provenance.js";
import { SequenceLabelingModel } from "./sequence_runtime.js";
import { startsEntity } from "./wapiti_runtime.js";

export class FulltextParserOnnx {
  constructor(
    readonly model: SequenceLabelingModel,
    readonly featureGenerator?: FulltextFeatureGenerator,
  ) {}

  async parseDetailed(
    tokens: string[],
    rawFeaturesByToken: string[][],
    origins?: SequenceItemOrigin[],
    featureColumnsByToken?: string[][],
  ): Promise<FulltextParseResult> {
    const labeledTokens = await this.model.labelTokensDetailed(tokens, rawFeaturesByToken, featureColumnsByToken);
    const spans = collectStructuredFulltextSpans(labeledTokens, origins);
    return {
      fields: collectFulltextFieldsFromStructuredSpans(spans),
      spans,
      tokens: labeledTokens,
    };
  }

  async parseTextDetailed(text: string): Promise<FulltextParseResult> {
    if (!this.featureGenerator) {
      throw new Error("parseTextDetailed requires a FulltextFeatureGenerator");
    }
    const built = await this.featureGenerator.buildConcreteFeatures(text, this.model.metadata);
    return this.parseDetailed(built.tokens, built.rawFeaturesByToken, built.origins, built.featureColumnsByToken);
  }

  async parseLayoutDetailed(layout: PdfLayoutDocument, bodySpans?: StructuredSpan[]): Promise<FulltextParseResult> {
    if (!this.featureGenerator) {
      throw new Error("parseLayoutDetailed requires a FulltextFeatureGenerator");
    }
    const built = await this.featureGenerator.buildConcreteFeaturesFromLayout(layout, this.model.metadata, bodySpans);
    return this.parseDetailed(built.tokens, built.rawFeaturesByToken, built.origins, built.featureColumnsByToken);
  }
}

export function collectStructuredFulltextSpans(
  labeledTokens: ModelTokenLabel[],
  origins?: SequenceItemOrigin[],
): StructuredSpan[] {
  const spans: StructuredSpan[] = [];
  let currentLabel: string | null = null;
  let tokenStart = -1;
  let tokenEnd = -1;
  const parts: string[] = [];
  const scores: number[] = [];

  const flush = (): void => {
    if (!currentLabel || parts.length === 0 || tokenStart < 0 || tokenEnd < tokenStart) {
      currentLabel = null;
      tokenStart = -1;
      tokenEnd = -1;
      parts.length = 0;
      scores.length = 0;
      return;
    }
    spans.push({
      label: currentLabel,
      text: normalizeJoined(parts),
      tokenStart,
      tokenEnd,
      confidence: average(scores),
      source: "model",
      ...buildSpanProvenance(origins, tokenStart, tokenEnd),
    });
    currentLabel = null;
    tokenStart = -1;
    tokenEnd = -1;
    parts.length = 0;
    scores.length = 0;
  };

  for (const item of labeledTokens) {
    if (item.plainLabel === "<other>") {
      flush();
      continue;
    }
    if (startsEntity(item.label, currentLabel) || (currentLabel && item.plainLabel !== currentLabel) || shouldBreakFulltextSpan(origins, tokenEnd, item.index, item.plainLabel)) {
      flush();
    }
    if (!currentLabel) {
      tokenStart = item.index;
    }
    currentLabel = item.plainLabel;
    tokenEnd = item.index;
    parts.push(item.token);
    scores.push(item.confidence);
  }

  flush();
  return spans.sort(compareStructuredSpans);
}

export function collectFulltextFieldsFromStructuredSpans(spans: StructuredSpan[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const span of spans) {
    const key = span.label.replace(/^<|>$/g, "");
    if (!out[key]) out[key] = [];
    out[key].push(span.text);
  }
  return out;
}

function shouldBreakFulltextSpan(
  origins: SequenceItemOrigin[] | undefined,
  previousIndex: number,
  currentIndex: number,
  plainLabel: string,
): boolean {
  if (!origins || previousIndex < 0 || currentIndex < 0) return false;
  const previous = origins[previousIndex];
  const current = origins[currentIndex];
  if (!previous || !current) return false;
  if (plainLabel === "<paragraph>") {
    return previous.pageIndex !== current.pageIndex || previous.blockIndex !== current.blockIndex || previous.lineIndex !== current.lineIndex;
  }
  if (plainLabel === "<section>" || plainLabel === "<section_marker>") {
    return previous.pageIndex !== current.pageIndex || previous.lineIndex !== current.lineIndex;
  }
  return false;
}

function normalizeJoined(tokens: string[]): string {
  return tokens
    .join(" ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/([([{])\s+/g, "$1")
    .replace(/\s+([)\]}])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function average(values: number[]): number {
  return values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}
