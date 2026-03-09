import { StructuredSpan } from "./types.js";
import { SequenceLabelingModel } from "./sequence_runtime.js";
import { startsEntity } from "./wapiti_runtime.js";

export function collectCitationSpans(
  labeledTokens: Awaited<ReturnType<SequenceLabelingModel["labelTokensDetailed"]>>,
): StructuredSpan[] {
  const spans: StructuredSpan[] = [];
  let currentLabel: string | null = null;
  let tokenStart = -1;
  let tokenEnd = -1;
  const parts: string[] = [];
  const scores: number[] = [];
  const flush = (): void => {
    if (!currentLabel || parts.length === 0) return void reset();
    spans.push({
      label: currentLabel,
      text: normalizeJoined(parts),
      tokenStart,
      tokenEnd,
      confidence: avg(scores),
      source: "model",
    });
    reset();
  };
  const reset = (): void => {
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
    if (startsEntity(item.label, currentLabel) || (currentLabel && item.plainLabel !== currentLabel)) {
      flush();
    }
    if (!currentLabel) tokenStart = item.index;
    currentLabel = item.plainLabel;
    tokenEnd = item.index;
    parts.push(item.token);
    scores.push(item.confidence);
  }
  flush();
  return spans;
}

export function firstSpan(spans: StructuredSpan[], label: string): string | undefined {
  return spans.find((span) => span.label === label)?.text;
}

export function longestSpan(spans: StructuredSpan[], label: string): string | undefined {
  return spans
    .filter((span) => span.label === label)
    .sort((a, b) => b.text.length - a.text.length)[0]?.text;
}

export function joinSpans(spans: StructuredSpan[], label: string): string | undefined {
  const values = spans.filter((span) => span.label === label).map((span) => span.text).filter(Boolean);
  return values.length ? dedupe(values).join(" ; ") : undefined;
}

export function trimCitationLead(text: string): string {
  return text.replace(/^[\s([{<.,;:]+/, "").replace(/[\s)\]}>.,;:]+$/, "").trim();
}

export function synthesizeTitleFromTech(institution: string | undefined, tech: string | undefined): string | undefined {
  const cleanInstitution = normalizeSimpleFieldText(institution);
  const cleanTech = normalizeSimpleFieldText(tech);
  if (!cleanTech || !cleanInstitution) return undefined;
  const parts = cleanInstitution
    .split(/\s*\.\s*/)
    .map((part) => normalizeSimpleFieldText(part))
    .filter(Boolean) as string[];
  if (parts.length < 2) return undefined;
  const tail = parts[parts.length - 1];
  if (!tail) return undefined;
  return normalizeSimpleFieldText(`${tail} ${cleanTech}`);
}

export function cleanupInstitutionAfterTitleSynthesis(institution: string | undefined): string | undefined {
  const cleanInstitution = normalizeSimpleFieldText(institution);
  if (!cleanInstitution) return undefined;
  const parts = cleanInstitution
    .split(/\s*\.\s*/)
    .map((part) => normalizeSimpleFieldText(part))
    .filter(Boolean) as string[];
  if (parts.length < 2) return cleanInstitution;
  return parts[0];
}

export function shouldReplaceRecoveredTitle(
  currentTitle: string | undefined,
  candidate: string,
  authors: string[],
  editors: string[],
  institution: string | undefined,
  publisher: string | undefined,
  sameFold: (left: string | undefined, right: string | undefined) => boolean,
  countContributorSurnameHits: (value: string | undefined, authors: string[], editors: string[]) => number,
): boolean {
  if (!currentTitle) return true;
  if (sameFold(currentTitle, institution) || sameFold(currentTitle, publisher)) return true;
  if (/^\d{4}$/.test(currentTitle)) return true;
  if (/^(?:\d+|[a-z0-9_-]{1,8})$/i.test(currentTitle)) return true;
  if (currentTitle.includes(",") && countContributorSurnameHits(currentTitle, authors, editors) >= 1) return true;
  return candidate.length > currentTitle.length + 10;
}

function normalizeJoined(tokens: string[]): string {
  return tokens.join(" ").replace(/\s+([,.;:!?])/g, "$1").replace(/\s+/g, " ").trim();
}

function avg(values: number[]): number {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
}

function normalizeSimpleFieldText(value: string | undefined): string | undefined {
  if (!value) return undefined;
  return value
    .replace(/([A-Za-z])-\s+([a-z])/g, "$1$2")
    .replace(/\u00ad/g, "")
    .replace(/\s+/g, " ")
    .replace(/^[,;:.\-]+/, "")
    .replace(/[;,]+$/, "")
    .trim() || undefined;
}

function dedupe(values: string[]): string[] {
  return Array.from(new Set(values.map((value) => value.trim()).filter(Boolean)));
}
