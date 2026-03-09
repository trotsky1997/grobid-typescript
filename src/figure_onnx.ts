import { ParsedFigure, SequenceItemOrigin, StructuredSpan } from './types.js';
import { FigureFeatureGenerator } from './figure_features.js';
import { PdfLayoutDocument } from './pdf_layout.js';
import { buildSpanProvenance } from './span_provenance.js';
import { SequenceLabelingModel } from './sequence_runtime.js';

export class FigureParserOnnx {
  constructor(readonly model: SequenceLabelingModel, readonly featureGenerator: FigureFeatureGenerator, readonly kind: 'figure' | 'table' = 'figure') {}

  async parseTextDetailed(text: string): Promise<ParsedFigure> {
    const built = await this.featureGenerator.buildConcreteFeatures(text, this.model.metadata);
    const labeled = await this.model.labelTokensDetailed(built.tokens, built.rawFeaturesByToken, built.featureColumnsByToken);
    return toParsedFigure(collectFigureSpans(labeled), text, this.kind);
  }

  async parseLayoutDetailed(layout: PdfLayoutDocument): Promise<ParsedFigure> {
    const built = await this.featureGenerator.buildConcreteFeaturesFromLayout(layout, this.model.metadata);
    const labeled = await this.model.labelTokensDetailed(built.tokens, built.rawFeaturesByToken, built.featureColumnsByToken);
    return toParsedFigure(collectFigureSpans(labeled, built.origins), built.tokens.join(' '), this.kind);
  }
}

function collectFigureSpans(labeledTokens: Awaited<ReturnType<SequenceLabelingModel['labelTokensDetailed']>>, origins?: SequenceItemOrigin[]): StructuredSpan[] {
  const spans: StructuredSpan[] = [];
  let currentLabel: string | null = null;
  let tokenStart = -1;
  let tokenEnd = -1;
  const parts: string[] = [];
  const scores: number[] = [];
  const flush = (): void => {
    if (!currentLabel || parts.length === 0) {
      currentLabel = null; tokenStart = -1; tokenEnd = -1; parts.length = 0; scores.length = 0; return;
    }
    spans.push({ label: currentLabel, text: normalize(parts), tokenStart, tokenEnd, confidence: avg(scores), source: 'model', ...buildSpanProvenance(origins, tokenStart, tokenEnd) });
    currentLabel = null; tokenStart = -1; tokenEnd = -1; parts.length = 0; scores.length = 0;
  };
  for (const item of labeledTokens) {
    if (item.plainLabel === '<other>') { flush(); continue; }
    if (item.label.startsWith('I-') || (currentLabel && item.plainLabel !== currentLabel)) flush();
    if (!currentLabel) tokenStart = item.index;
    currentLabel = item.plainLabel;
    tokenEnd = item.index;
    parts.push(item.token);
    scores.push(item.confidence);
  }
  flush();
  return spans;
}

function toParsedFigure(spans: StructuredSpan[], raw: string, kind: 'figure' | 'table'): ParsedFigure {
  const by = (label: string) => spans.filter((span) => span.label === label).map((span) => span.text).filter(Boolean);
  const normalized = normalizeRawGraphic(raw, kind);
  const fallback = extractGraphicLead(normalized, kind);
  const modelLabel = normalizeGraphicLabel(by('<label>').join(' ').trim());
  const fallbackLabel = normalizeGraphicLabel(fallback.label);
  const label = modelLabel ?? fallbackLabel;
  const modelHeader = normalizeGraphicHeader(by('<figure_head>').join(' ').trim(), kind);
  const fallbackHeader = normalizeGraphicHeader(fallback.header ?? (label ? `${kind === 'figure' ? 'Figure' : 'Table'} ${label}` : undefined), kind);
  const content = normalizeGraphicContent(by('<content>').join(' ').trim() || undefined, normalized, kind);
  return {
    kind,
    raw: normalized,
    label,
    header: modelHeader ?? fallbackHeader,
    caption: normalizeGraphicCaption(by('<figDesc>').join(' ').trim() || fallback.caption, normalized, kind, content),
    content,
    note: by('<note>').join(' ').trim() || undefined,
    spans,
  };
}

function normalize(parts: string[]): string { return parts.join(' ').replace(/\s+([,.;:!?])/g, '$1').replace(/\s+/g, ' ').trim(); }
function avg(values: number[]): number { return values.length ? values.reduce((a,b)=>a+b,0)/values.length : 0; }

function normalizeRawGraphic(raw: string, kind: 'figure' | 'table'): string {
  const normalized = raw.replace(/\s+/g, ' ').trim();
  const leadPattern = kind === 'figure' ? /\bFigure\s+[A-Z]?\d+[:.]/i : /\bTable\s+[A-Z]?\d+[:.]/i;
  const index = normalized.search(leadPattern);
  return index >= 0 ? normalized.slice(index).trim() : normalized;
}

function extractGraphicLead(raw: string, kind: 'figure' | 'table'): { label?: string; header?: string; caption?: string } {
  const pattern = kind === 'figure'
    ? /^\s*Figure\s+([A-Z]?\d+)\s*[:.]?\s*(.*)$/i
    : /^\s*Table\s+([A-Z]?\d+)\s*[:.]?\s*(.*)$/i;
  const match = pattern.exec(raw);
  if (!match) {
    return {};
  }
  return {
    label: match[1],
    header: `${kind === 'figure' ? 'Figure' : 'Table'} ${match[1]}`,
    caption: trimGraphicCaption(match[2] ?? '', kind),
  };
}

function trimGraphicCaption(text: string, kind: 'figure' | 'table'): string | undefined {
  let normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) {
    return undefined;
  }
  const hardStops = kind === 'table'
    ? [/\bComparison with other\b/i, /\bAs shown in Table\b/i, /\bbenchmark\.\s+As shown\b/i]
    : [];
  for (const pattern of hardStops) {
    const match = pattern.exec(normalized);
    if (match && match.index > 20) {
      normalized = normalized.slice(0, match.index).trim();
    }
  }

  const tokens = normalized.split(/\s+/);
  let streak = 0;
  let cutIndex = -1;
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    const numericish = /^[-+]?(?:\d+(?:\.\d+)?|[A-Z]{2,}\d*|maj@\d+|rm@\d+)$/i.test(token);
    streak = numericish ? streak + 1 : 0;
    if (streak >= 6 && i > 12) {
      cutIndex = i - streak + 1;
      break;
    }
  }
  if (cutIndex > 0) {
    normalized = tokens.slice(0, cutIndex).join(' ').trim();
  }
  return normalized || undefined;
}

function normalizeGraphicLabel(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const match = /([A-Z]?\d+)/.exec(value);
  return match?.[1];
}

function normalizeGraphicHeader(value: string | undefined, kind: 'figure' | 'table'): string | undefined {
  if (!value) return undefined;
  const label = normalizeGraphicLabel(value);
  if (label) {
    return `${kind === 'figure' ? 'Figure' : 'Table'} ${label}`;
  }
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (/^(figure|table)\s*[:.]?$/i.test(normalized)) {
    return undefined;
  }
  return normalized;
}

function normalizeGraphicCaption(value: string | undefined, raw: string, kind: 'figure' | 'table', content?: string): string | undefined {
  const cleaned = trimGraphicCaption(value ?? '', kind);
  if (cleaned && cleaned.length > 6 && (!content || !cleaned.startsWith(content.slice(0, Math.min(content.length, 32))))) {
    return cleaned;
  }
  return extractGraphicLead(raw, kind).caption;
}

function normalizeGraphicContent(value: string | undefined, raw: string, kind: 'figure' | 'table'): string | undefined {
  const normalized = (value ?? '').replace(/\s+/g, ' ').trim();
  if (!normalized) {
    return undefined;
  }
  const caption = extractGraphicLead(raw, kind).caption;
  if (caption && normalized.startsWith(caption)) {
    const trimmed = normalized.slice(caption.length).trim();
    return trimmed || undefined;
  }
  if (kind === 'table' && /^this\s+(?:demonstrates|shows|indicates|suggests)/i.test(normalized)) {
    return undefined;
  }
  return normalized;
}
