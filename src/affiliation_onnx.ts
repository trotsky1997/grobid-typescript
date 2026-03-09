import { ParsedAffiliation, StructuredSpan } from "./types.js";
import { SequenceLabelingModel } from "./sequence_runtime.js";
import { startsEntity } from "./wapiti_runtime.js";
import { AffiliationFeatureGenerator } from "./affiliation_features.js";

export class AffiliationAddressParserOnnx {
  constructor(readonly model: SequenceLabelingModel, readonly featureGenerator: AffiliationFeatureGenerator) {}

  async parseTextDetailed(text: string): Promise<ParsedAffiliation[]> {
    const built = await this.featureGenerator.buildConcreteFeatures(text, this.model.metadata);
    const labeled = await this.model.labelTokensDetailed(built.tokens, built.rawFeaturesByToken, built.featureColumnsByToken);
    const spans = collectAffiliationSpans(labeled);
    return collectAffiliations(text, spans);
  }
}

function collectAffiliationSpans(labeledTokens: Awaited<ReturnType<SequenceLabelingModel["labelTokensDetailed"]>>): StructuredSpan[] {
  const spans: StructuredSpan[] = [];
  let currentLabel: string | null = null;
  let tokenStart = -1;
  let tokenEnd = -1;
  const parts: string[] = [];
  const scores: number[] = [];
  const flush = (): void => {
    if (!currentLabel || parts.length === 0) return void reset();
    spans.push({ label: currentLabel, text: normalizeJoined(parts), tokenStart, tokenEnd, confidence: avg(scores), source: "model" });
    reset();
  };
  const reset = (): void => { currentLabel = null; tokenStart = -1; tokenEnd = -1; parts.length = 0; scores.length = 0; };
  for (const item of labeledTokens) {
    if (item.plainLabel === "<other>") { flush(); continue; }
    if (startsEntity(item.label, currentLabel) || (currentLabel && item.plainLabel !== currentLabel)) flush();
    if (!currentLabel) tokenStart = item.index;
    currentLabel = item.plainLabel;
    tokenEnd = item.index;
    parts.push(item.token);
    scores.push(item.confidence);
  }
  flush();
  return spans;
}

function collectAffiliations(raw: string, spans: StructuredSpan[]): ParsedAffiliation[] {
  if (spans.length === 0) {
    return raw.trim() ? [{ raw: raw.trim(), institutions: [], departments: [], laboratories: [], spans: [] }] : [];
  }

  const affiliations: ParsedAffiliation[] = [];
  let current = createAffiliation(raw);
  const flush = (): void => {
    if (current.institutions.length || current.departments.length || current.laboratories.length || current.country || current.settlement || current.addrLine || current.raw.trim()) {
      affiliations.push(finalizeAffiliation(current));
    }
    current = createAffiliation(raw);
  };

  for (const span of spans) {
    const label = span.label;
    if (label === "<marker>" && (current.institutions.length || current.departments.length || current.laboratories.length || current.country || current.settlement)) {
      flush();
    }
    current.spans.push(span);
    switch (label) {
      case "<marker>":
        current.marker = joinPart(current.marker, span.text);
        break;
      case "<institution>":
        current.institutions.push(span.text);
        break;
      case "<department>":
        current.departments.push(span.text);
        break;
      case "<laboratory>":
        current.laboratories.push(span.text);
        break;
      case "<country>":
        current.country = joinPart(current.country, span.text);
        break;
      case "<settlement>":
        current.settlement = joinPart(current.settlement, span.text);
        break;
      case "<region>":
        current.region = joinPart(current.region, span.text);
        break;
      case "<postCode>":
        current.postCode = joinPart(current.postCode, span.text);
        break;
      case "<postBox>":
        current.postBox = joinPart(current.postBox, span.text);
        break;
      case "<addrLine>":
        current.addrLine = joinPart(current.addrLine, span.text);
        break;
      default:
        current.note = joinPart(current.note, span.text);
        break;
    }
  }

  flush();
  return affiliations.filter((item) => item.institutions.length || item.departments.length || item.laboratories.length || item.country || item.settlement || item.raw);
}

function createAffiliation(raw: string): ParsedAffiliation {
  return { raw: raw.trim(), institutions: [], departments: [], laboratories: [], spans: [] };
}

function finalizeAffiliation(value: ParsedAffiliation): ParsedAffiliation {
  return {
    ...value,
    institutions: dedupe(value.institutions),
    departments: dedupe(value.departments),
    laboratories: dedupe(value.laboratories),
  };
}

function dedupe(values: string[]): string[] { return Array.from(new Set(values.map((v) => v.trim()).filter(Boolean))); }
function joinPart(left: string | undefined, right: string): string { return [left, right].filter(Boolean).join(" ").replace(/\s+/g, " ").trim(); }
function normalizeJoined(tokens: string[]): string { return tokens.join(" ").replace(/\s+([,.;:!?])/g, "$1").replace(/\s+/g, " ").trim(); }
function avg(values: number[]): number { return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0; }
