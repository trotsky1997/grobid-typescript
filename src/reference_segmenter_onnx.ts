import {
  LabeledReferenceSegment,
  ModelTokenLabel,
  ReferenceSegmentParseResult,
  SequenceItemOrigin,
  StructuredSpan,
  TokenLabel,
} from "./types.js";
import { ReferenceFeatureGenerator } from "./reference_features.js";
import { buildSpanProvenance } from "./span_provenance.js";
import { SequenceLabelingModel } from "./sequence_runtime.js";
import { startsEntity } from "./wapiti_runtime.js";

export class ReferenceSegmenterOnnx {
  readonly model: SequenceLabelingModel;
  readonly featureGenerator?: ReferenceFeatureGenerator;

  constructor(model: SequenceLabelingModel, featureGenerator?: ReferenceFeatureGenerator) {
    this.model = model;
    this.featureGenerator = featureGenerator;
  }

  async segment(tokens: string[], rawFeaturesByToken: string[][]): Promise<LabeledReferenceSegment[]> {
    const detailed = await this.segmentDetailed(tokens, rawFeaturesByToken);
    return detailed.segments;
  }

  async segmentDetailed(
    tokens: string[],
    rawFeaturesByToken: string[][],
    origins?: SequenceItemOrigin[],
    featureColumnsByToken?: string[][],
  ): Promise<ReferenceSegmentParseResult> {
    const labeledTokens = await this.model.labelTokensDetailed(tokens, rawFeaturesByToken, featureColumnsByToken);
    const spans = collectStructuredReferenceSpans(labeledTokens, origins);
    return {
      segments: collectReferenceSegmentsFromStructuredSpans(spans),
      spans,
      tokens: labeledTokens,
    };
  }

  async segmentText(text: string): Promise<LabeledReferenceSegment[]> {
    const detailed = await this.segmentTextDetailed(text);
    return detailed.segments;
  }

  async segmentTextDetailed(text: string, lineOrigins?: SequenceItemOrigin[]): Promise<ReferenceSegmentParseResult> {
    if (!this.featureGenerator) {
      throw new Error("segmentText requires a ReferenceFeatureGenerator");
    }
    const built = await this.featureGenerator.buildConcreteFeatures(text, this.model.metadata, lineOrigins);
    return this.segmentDetailed(built.tokens, built.rawFeaturesByToken, built.origins, built.featureColumnsByToken);
  }
}

export function collectReferenceSegments(labeledTokens: TokenLabel[]): LabeledReferenceSegment[] {
  const results: LabeledReferenceSegment[] = [];
  const labelParts: string[] = [];
  const referenceParts: string[] = [];

  const flush = (): void => {
    const reference = normalizeJoined(referenceParts);
    if (!reference) {
      labelParts.length = 0;
      referenceParts.length = 0;
      return;
    }

    const label = normalizeJoined(labelParts);
    results.push({
      label: label.length > 0 ? label : null,
      reference,
    });
    labelParts.length = 0;
    referenceParts.length = 0;
  };

  for (const item of labeledTokens) {
    const beginsEntity = startsEntity(item.label, null);
    if (beginsEntity && referenceParts.length > 0) {
      flush();
    }

    if (item.plainLabel === "<label>") {
      labelParts.push(item.token);
      continue;
    }

    if (item.plainLabel === "<reference>") {
      referenceParts.push(item.token);
      continue;
    }

    if (item.plainLabel === "<other>" && referenceParts.length > 0) {
      flush();
    }
  }

  flush();
  return results;
}

export function collectStructuredReferenceSpans(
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

export function collectReferenceSegmentsFromStructuredSpans(spans: StructuredSpan[]): LabeledReferenceSegment[] {
  const results: LabeledReferenceSegment[] = [];
  let currentLabel: string | null = null;
  let currentReference: string | null = null;

  const flush = (): void => {
    if (!currentReference) {
      currentLabel = null;
      currentReference = null;
      return;
    }
    results.push({
      label: currentLabel,
      reference: currentReference,
    });
    currentLabel = null;
    currentReference = null;
  };

  for (const span of spans) {
    if (span.label === "<label>") {
      if (currentReference) {
        flush();
      }
      currentLabel = span.text || null;
      continue;
    }
    if (span.label === "<reference>") {
      if (currentReference) {
        currentReference = `${currentReference} ${span.text}`.trim();
      } else {
        currentReference = span.text;
      }
      continue;
    }
    if (currentReference) {
      flush();
    }
  }

  flush();
  return results;
}

function normalizeJoined(tokens: string[]): string {
  return tokens.join(" ").replace(/\s+/g, " ").trim();
}

function average(values: number[]): number {
  if (values.length === 0) {
    return 0;
  }
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}
