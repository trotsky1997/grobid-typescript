import { ParsedDate, StructuredSpan } from "./types.js";
import { SequenceLabelingModel } from "./sequence_runtime.js";
import { startsEntity } from "./wapiti_runtime.js";
import { DateFeatureGenerator } from "./date_features.js";

const MONTH_PATTERNS = [
  /^(jan|january|1|01)$/i,/^(feb|february|2|02)$/i,/^(mar|march|3|03)$/i,/^(apr|april|4|04)$/i,/^(may|5|05)$/i,/^(jun|june|6|06)$/i,
  /^(jul|july|7|07)$/i,/^(aug|august|8|08)$/i,/^(sep|sept|september|9|09)$/i,/^(oct|october|10)$/i,/^(nov|november|11)$/i,/^(dec|december|12)$/i,
];

export class DateParserOnnx {
  constructor(readonly model: SequenceLabelingModel, readonly featureGenerator: DateFeatureGenerator) {}

  async parseText(text: string): Promise<ParsedDate | undefined> {
    const built = await this.featureGenerator.buildConcreteFeatures(text, this.model.metadata);
    const labeled = await this.model.labelTokensDetailed(built.tokens, built.rawFeaturesByToken, built.featureColumnsByToken);
    const spans = collectDateSpans(labeled);
    return normalizeDate(spans, text);
  }
}

function collectDateSpans(labeledTokens: Awaited<ReturnType<SequenceLabelingModel["labelTokensDetailed"]>>): StructuredSpan[] {
  const spans: StructuredSpan[] = [];
  let currentLabel: string | null = null;
  let tokenStart = -1;
  let tokenEnd = -1;
  const parts: string[] = [];
  const scores: number[] = [];
  const flush = (): void => {
    if (!currentLabel || parts.length === 0) return void reset();
    spans.push({ label: currentLabel, text: parts.join(" ").trim(), tokenStart, tokenEnd, confidence: avg(scores), source: "model" });
    reset();
  };
  const reset = (): void => {
    currentLabel = null; tokenStart = -1; tokenEnd = -1; parts.length = 0; scores.length = 0;
  };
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

function normalizeDate(spans: StructuredSpan[], raw: string): ParsedDate | undefined {
  const out: ParsedDate = { raw };
  const yearText = spans.find((span) => span.label === "<year>")?.text;
  const monthText = spans.find((span) => span.label === "<month>")?.text;
  const dayText = spans.find((span) => span.label === "<day>")?.text;
  if (yearText) {
    const digits = yearText.replace(/\D/g, "");
    if (digits) {
      let year = Number(digits);
      if (year >= 20 && year < 100) year += 1900;
      else if (year >= 0 && year < 20) year += 2000;
      out.year = year;
    }
  }
  if (monthText) {
    const month = MONTH_PATTERNS.findIndex((pattern) => pattern.test(monthText.trim()));
    if (month >= 0) out.month = month + 1;
  }
  if (dayText) {
    const digits = Number(dayText.replace(/\D/g, ""));
    if (Number.isFinite(digits) && digits > 0 && digits <= 31) out.day = digits;
  }
  return out.year || out.month || out.day ? out : undefined;
}

function avg(values: number[]): number { return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0; }
