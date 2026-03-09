import { HeaderFieldMap, HeaderParseResult, LabeledSpan, ModelTokenLabel, SequenceItemOrigin, StructuredSpan, TokenLabel } from "./types.js";
import { HeaderFeatureGenerator } from "./header_features.js";
import { PdfLayoutDocument } from "./pdf_layout.js";
import { buildSpanProvenance } from "./span_provenance.js";
import { SequenceLabelingModel } from "./sequence_runtime.js";
import { startsEntity } from "./wapiti_runtime.js";

export class HeaderParserOnnx {
  readonly model: SequenceLabelingModel;
  readonly featureGenerator?: HeaderFeatureGenerator;

  constructor(model: SequenceLabelingModel, featureGenerator?: HeaderFeatureGenerator) {
    this.model = model;
    this.featureGenerator = featureGenerator;
  }

  async parse(tokens: string[], rawFeaturesByToken: string[][]): Promise<HeaderFieldMap> {
    const detailed = await this.parseDetailed(tokens, rawFeaturesByToken);
    return detailed.fields;
  }

  async parseDetailed(
    tokens: string[],
    rawFeaturesByToken: string[][],
    origins?: SequenceItemOrigin[],
    featureColumnsByToken?: string[][],
  ): Promise<HeaderParseResult> {
    const labeledTokens = await this.model.labelTokensDetailed(tokens, rawFeaturesByToken, featureColumnsByToken);
    const spans = collectStructuredHeaderSpans(labeledTokens, origins);
    return {
      fields: collectHeaderFieldsFromStructuredSpans(spans),
      spans,
      tokens: labeledTokens,
    };
  }

  async parseText(text: string): Promise<HeaderFieldMap> {
    const detailed = await this.parseTextDetailed(text);
    return detailed.fields;
  }

  async parseTextDetailed(text: string): Promise<HeaderParseResult> {
    if (!this.featureGenerator) {
      throw new Error("parseText requires a HeaderFeatureGenerator");
    }
    const built = await this.featureGenerator.buildConcreteFeatures(text, this.model.metadata);
    const parsed = await this.parseDetailed(built.tokens, built.rawFeaturesByToken, built.origins, built.featureColumnsByToken);
    const heuristicFields = this.featureGenerator.inferHeuristicFields(text);
    return {
      fields: mergeHeaderFields(parsed.fields, heuristicFields),
      spans: parsed.spans,
      tokens: parsed.tokens,
    };
  }

  async parseLayout(layout: PdfLayoutDocument): Promise<HeaderFieldMap> {
    const detailed = await this.parseLayoutDetailed(layout);
    return detailed.fields;
  }

  async parseLayoutDetailed(layout: PdfLayoutDocument): Promise<HeaderParseResult> {
    if (!this.featureGenerator) {
      throw new Error("parseLayout requires a HeaderFeatureGenerator");
    }
    const built = await this.featureGenerator.buildConcreteFeaturesFromLayout(layout, this.model.metadata);
    const parsed = await this.parseDetailed(built.tokens, built.rawFeaturesByToken, built.origins, built.featureColumnsByToken);
    const heuristicFields = this.featureGenerator.inferHeuristicFieldsFromLayout(layout);
    return {
      fields: mergeHeaderFields(parsed.fields, heuristicFields),
      spans: parsed.spans,
      tokens: parsed.tokens,
    };
  }
}

export function collectHeaderFields(labeledTokens: TokenLabel[]): HeaderFieldMap {
  const fields: HeaderFieldMap = {};
  for (const span of collectLabeledSpans(labeledTokens)) {
    const key = normalizeFieldLabel(span.label);
    if (!fields[key]) {
      fields[key] = [];
    }
    fields[key].push(span.text);
  }
  return fields;
}

export function collectLabeledSpans(labeledTokens: TokenLabel[]): LabeledSpan[] {
  const spans: LabeledSpan[] = [];
  let currentLabel: string | null = null;
  const parts: string[] = [];

  const flush = (): void => {
    if (!currentLabel || parts.length === 0) {
      currentLabel = null;
      parts.length = 0;
      return;
    }
    spans.push({
      label: currentLabel,
      text: normalizeJoined(parts),
    });
    currentLabel = null;
    parts.length = 0;
  };

  for (const item of labeledTokens) {
    if (item.plainLabel === "<other>") {
      flush();
      continue;
    }

    if (startsEntity(item.label, currentLabel) || (currentLabel && item.plainLabel !== currentLabel)) {
      flush();
    }

    currentLabel = item.plainLabel;
    parts.push(item.token);
  }

  flush();
  return spans;
}

export function collectStructuredHeaderSpans(
  labeledTokens: ModelTokenLabel[],
  origins?: SequenceItemOrigin[],
): StructuredSpan[] {
  return collectStructuredSpans(labeledTokens, origins);
}

export function collectHeaderFieldsFromStructuredSpans(spans: StructuredSpan[]): HeaderFieldMap {
  const fields: HeaderFieldMap = {};
  for (const span of spans) {
    const key = normalizeFieldLabel(span.label);
    if (!fields[key]) {
      fields[key] = [];
    }
    fields[key].push(span.text);
  }
  return fields;
}

function normalizeFieldLabel(label: string): string {
  return label.replace(/^<|>$/g, "");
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

function mergeHeaderFields(modelFields: HeaderFieldMap, heuristicFields: HeaderFieldMap): HeaderFieldMap {
  const merged: HeaderFieldMap = { ...modelFields };

  if (shouldReplaceTitle(modelFields.title)) {
    copyField(merged, heuristicFields, "title");
  }
  for (const key of ["author", "affiliation", "email", "web"]) {
    if (!merged[key]?.length) {
      copyField(merged, heuristicFields, key);
    }
  }
  return merged;
}

function shouldReplaceTitle(values: string[] | undefined): boolean {
  if (!values || values.length === 0) {
    return true;
  }
  const text = values.join(" ").trim();
  if (!text) {
    return true;
  }
  if (/@|https?:\/\/|www\./i.test(text)) {
    return true;
  }
  if (/\b(university|institute|department|school|laboratory|lab|college|centre|center|hospital)\b/i.test(text)) {
    return true;
  }
  return text.split(/\s+/).length < 4;
}

function copyField(target: HeaderFieldMap, source: HeaderFieldMap, key: string): void {
  if (!source[key]?.length) {
    return;
  }
  target[key] = source[key].slice();
}

function collectStructuredSpans(
  labeledTokens: ModelTokenLabel[],
  origins?: SequenceItemOrigin[],
): StructuredSpan[] {
  const spans: StructuredSpan[] = [];
  let currentLabel: string | null = null;
  const parts: string[] = [];
  const scores: number[] = [];
  let tokenStart = -1;
  let tokenEnd = -1;

  const flush = (): void => {
    if (!currentLabel || parts.length === 0 || tokenStart < 0 || tokenEnd < tokenStart) {
      currentLabel = null;
      parts.length = 0;
      scores.length = 0;
      tokenStart = -1;
      tokenEnd = -1;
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
    parts.length = 0;
    scores.length = 0;
    tokenStart = -1;
    tokenEnd = -1;
  };

  for (const item of labeledTokens) {
    if (item.plainLabel === "<other>") {
      flush();
      continue;
    }

    if (startsEntity(item.label, currentLabel) || (currentLabel && item.plainLabel !== currentLabel)) {
      flush();
    }

    if (!currentLabel) {
      tokenStart = item.index;
    }
    currentLabel = item.plainLabel;
    parts.push(item.token);
    scores.push(item.confidence);
    tokenEnd = item.index;
  }

  flush();
  return spans;
}

function average(values: number[]): number {
  if (values.length === 0) {
    return 0;
  }
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}
