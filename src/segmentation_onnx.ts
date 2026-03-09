import {
  HeaderFieldMap,
  LabeledSpan,
  ModelTokenLabel,
  SegmentationParseResult,
  SequenceItemOrigin,
  StructuredSpan,
  TokenLabel,
} from "./types.js";
import { PdfLayoutDocument } from "./pdf_layout.js";
import { SegmentationFeatureGenerator } from "./segmentation_features.js";
import { buildSpanProvenance } from "./span_provenance.js";
import { SequenceLabelingModel } from "./sequence_runtime.js";
import { startsEntity } from "./wapiti_runtime.js";

export class SegmentationParserOnnx {
  readonly model: SequenceLabelingModel;
  readonly featureGenerator?: SegmentationFeatureGenerator;

  constructor(model: SequenceLabelingModel, featureGenerator?: SegmentationFeatureGenerator) {
    this.model = model;
    this.featureGenerator = featureGenerator;
  }

  async parse(lines: string[], rawFeaturesByLine: string[][]): Promise<HeaderFieldMap> {
    const detailed = await this.parseDetailed(lines, rawFeaturesByLine);
    return detailed.sections;
  }

  async parseDetailed(
    lines: string[],
    rawFeaturesByLine: string[][],
    origins?: SequenceItemOrigin[],
    featureColumnsByLine?: string[][],
  ): Promise<SegmentationParseResult> {
    const labeledLines = await this.model.labelTokensDetailed(lines, rawFeaturesByLine, featureColumnsByLine);
    const spans = collectStructuredSegmentationSpans(labeledLines, origins);
    return {
      sections: collectSegmentationSectionsFromStructuredSpans(spans),
      spans,
      lines: labeledLines,
    };
  }

  async parseText(text: string): Promise<HeaderFieldMap> {
    const detailed = await this.parseTextDetailed(text);
    return detailed.sections;
  }

  async parseTextDetailed(text: string): Promise<SegmentationParseResult> {
    if (!this.featureGenerator) {
      throw new Error("parseText requires a SegmentationFeatureGenerator");
    }
    const built = await this.featureGenerator.buildConcreteFeatures(text, this.model.metadata);
    return this.parseDetailed(built.lines, built.rawFeaturesByLine, built.origins, built.featureColumnsByLine);
  }

  async parseLayout(layout: PdfLayoutDocument): Promise<HeaderFieldMap> {
    const detailed = await this.parseLayoutDetailed(layout);
    return detailed.sections;
  }

  async parseLayoutDetailed(layout: PdfLayoutDocument): Promise<SegmentationParseResult> {
    if (!this.featureGenerator) {
      throw new Error("parseLayout requires a SegmentationFeatureGenerator");
    }
    const built = await this.featureGenerator.buildConcreteFeaturesFromLayout(layout, this.model.metadata);
    return this.parseDetailed(built.lines, built.rawFeaturesByLine, built.origins, built.featureColumnsByLine);
  }
}

export function collectSegmentationSections(labeledLines: TokenLabel[]): HeaderFieldMap {
  const sections: HeaderFieldMap = {};
  for (const span of collectSegmentationSpans(labeledLines)) {
    const key = span.label.replace(/^<|>$/g, "");
    if (!sections[key]) {
      sections[key] = [];
    }
    sections[key].push(span.text);
  }
  return sections;
}

export function collectSegmentationSpans(labeledLines: TokenLabel[]): LabeledSpan[] {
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
      text: parts.join("\n").trim(),
    });
    currentLabel = null;
    parts.length = 0;
  };

  for (const item of labeledLines) {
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

export function collectStructuredSegmentationSpans(
  labeledLines: ModelTokenLabel[],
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
      text: parts.join("\n").trim(),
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

  for (const item of labeledLines) {
    if (item.plainLabel === "<other>") {
      flush();
      continue;
    }

    if (
      startsEntity(item.label, currentLabel) ||
      (currentLabel && item.plainLabel !== currentLabel) ||
      shouldBreakSegmentationSpan(origins, tokenEnd, item.index)
    ) {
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

function shouldBreakSegmentationSpan(
  origins: SequenceItemOrigin[] | undefined,
  previousIndex: number,
  currentIndex: number,
): boolean {
  if (!origins || previousIndex < 0 || currentIndex < 0) {
    return false;
  }

  const previous = origins[previousIndex];
  const current = origins[currentIndex];
  if (!previous || !current) {
    return false;
  }

  if (previous.pageIndex !== current.pageIndex) {
    return true;
  }
  if (previous.columnIndex !== current.columnIndex) {
    return true;
  }
  if (previous.blockIndex !== current.blockIndex) {
    return true;
  }
  if (
    previous.lineIndex !== undefined &&
    current.lineIndex !== undefined &&
    current.lineIndex - previous.lineIndex > 1
  ) {
    return true;
  }
  return false;
}

export function collectSegmentationSectionsFromStructuredSpans(spans: StructuredSpan[]): HeaderFieldMap {
  const sections: HeaderFieldMap = {};
  for (const span of spans) {
    const key = span.label.replace(/^<|>$/g, "");
    if (!sections[key]) {
      sections[key] = [];
    }
    sections[key].push(span.text);
  }
  return sections;
}

function average(values: number[]): number {
  if (values.length === 0) {
    return 0;
  }
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}
