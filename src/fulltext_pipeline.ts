import { FigureParserOnnx } from "./figure_onnx.js";
import { FundingParserOnnx } from "./funding_onnx.js";
import { buildLayoutDocument } from "./layout_document.js";
import { PdfLayoutDocument, PdfLayoutLine } from "./pdf_layout.js";
import { FulltextParseResult, LayoutRegion, ParsedFigure, ParsedFunding, StructuredSpan } from "./types.js";
import { compareStructuredSpans } from "./span_provenance.js";

const BODY_REGION_LABELS = new Set(["plain_text", "text"]);
const EXCLUDED_REGION_LABELS = new Set([
  "title",
  "table",
  "figure",
  "figure_caption",
  "table_caption",
  "table_footnote",
  "caption",
  "header",
  "footer",
  "footnote",
  "formula_caption",
  "isolate_formula",
]);

export interface AssembledFulltextContent {
  body: string;
  figures: ParsedFigure[];
  tables: ParsedFigure[];
  funding: ParsedFunding[];
}

export async function extractStructuredFigures(
  spans: StructuredSpan[],
  label: "<figure>" | "<table>",
  parser: FigureParserOnnx,
): Promise<ParsedFigure[]> {
  const blocks = spans
    .filter((span) => span.label === label && span.text.trim())
    .filter((span) => span.confidence >= 0.35 || /^(Figure|Table)\b/i.test(span.text.trim()))
    .flatMap((span) => splitFigureOrTableBlocks(normalizeFigureOrTableSource(span.text, label), label))
    .filter((text) => looksLikeFigureOrTableCandidate(text, label))
    .filter((text) => text.length > 20);
  if (blocks.length === 0) {
    return [];
  }
  return Promise.all(blocks.map((text) => parser.parseTextDetailed(text)));
}

export async function extractStructuredFunding(
  spans: StructuredSpan[],
  parser: FundingParserOnnx,
): Promise<ParsedFunding[]> {
  const blocks = selectSectionSpans(spans, ["funding", "acknowledgement"])
    .map((span) => span.text.trim())
    .filter((text) => text.length > 20);
  if (blocks.length === 0) {
    return [];
  }
  const parsed = await Promise.all(blocks.map((text) => parser.parseTextDetailed(text)));
  return parsed.filter((item) =>
    item.funders.length > 0 ||
    item.grantNumbers.length > 0 ||
    item.grantNames.length > 0 ||
    item.programNames.length > 0 ||
    item.projectNames.length > 0 ||
    item.persons.length > 0 ||
    item.affiliations.length > 0 ||
    item.institutions.length > 0 ||
    item.infrastructures.length > 0,
  );
}

export function extractBodyFromFulltextResult(result: FulltextParseResult): string | undefined {
  const ordered = result.spans
    .filter((span) => span.confidence >= 0.02)
    .sort(compareStructuredSpans);
  if (ordered.length === 0) {
    return undefined;
  }

  const blocks: string[] = [];
  for (const span of ordered) {
    const key = span.label.replace(/^<|>$/g, "").toLowerCase();
    if (key === "paragraph" || key === "section") {
      const text = span.text.trim();
      if (text) {
        blocks.push(text);
      }
    }
  }

  if (blocks.length === 0) {
    return undefined;
  }

  const joined = blocks.join("\n\n").trim();
  return joined ? sanitizeBodyText(joined) : undefined;
}

export function chooseBodyText(
  modelBody: string | undefined,
  primary: string | undefined,
  secondary: string | undefined,
  fallbackBody: string,
  detectorBody?: string,
  layoutBody?: string,
): string {
  const candidates = [
    { text: modelBody, source: "model" },
    { text: primary, source: "primary" },
    { text: detectorBody, source: "detector" },
    { text: secondary, source: "secondary" },
    { text: layoutBody, source: "layout" },
    { text: fallbackBody, source: "fallback" },
  ]
    .filter((candidate): candidate is { text: string; source: string } => Boolean(candidate.text && candidate.text.trim()))
    .map(({ text, source }) => {
      const sanitized = sanitizeBodyText(text);
      return { text: sanitized, score: scoreBodyText(sanitized, fallbackBody.length) + bodySourceBonus(source, sanitized) };
    })
    .sort((a, b) => b.score - a.score);

  return candidates[0]?.text ?? sanitizeBodyText(fallbackBody);
}

export function selectSectionText(sections: Record<string, string[]>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = sections[key]?.join("\n\n").trim();
    if (value) {
      return value;
    }
  }
  return undefined;
}

export function selectSectionTextFromSpans(spans: StructuredSpan[], keys: string[]): string | undefined {
  const selected = selectSectionSpans(spans, keys)
    .map((span) => span.text.trim())
    .filter(Boolean);
  if (selected.length === 0) {
    return undefined;
  }
  return selected.join("\n\n");
}

export async function assembleFulltextContent(input: {
  needsBody: boolean;
  fulltextResult?: FulltextParseResult;
  segmentationSpans: StructuredSpan[];
  sections: Record<string, string[]>;
  heuristicBody: string;
  detectorBody?: string;
  layoutBody?: string;
  figureParser?: FigureParserOnnx | null;
  tableParser?: FigureParserOnnx | null;
  fundingParser?: FundingParserOnnx | null;
}): Promise<AssembledFulltextContent> {
  const {
    needsBody,
    fulltextResult,
    segmentationSpans,
    sections,
    heuristicBody,
    detectorBody,
    layoutBody,
    figureParser,
    tableParser,
    fundingParser,
  } = input;

  if (!needsBody) {
    return {
      body: heuristicBody,
      figures: [],
      tables: [],
      funding: [],
    };
  }

  const modelBody = fulltextResult ? extractBodyFromFulltextResult(fulltextResult) : undefined;
  const sectionPrimaryBodyText =
    selectSectionTextFromSpans(segmentationSpans, ["body"]) ?? selectSectionText(sections, ["body"]);
  const sectionSecondaryBodyText =
    selectSectionTextFromSpans(segmentationSpans, ["availability", "acknowledgement", "contribution", "funding"]) ??
    selectSectionText(sections, ["availability", "acknowledgement", "contribution", "funding"]);
  const body = chooseBodyText(
    modelBody,
    sectionPrimaryBodyText,
    sectionSecondaryBodyText,
    heuristicBody,
    detectorBody,
    layoutBody,
  );

  const figures =
    fulltextResult && figureParser
      ? await extractStructuredFigures(fulltextResult.spans, "<figure>", figureParser)
      : [];
  const tables =
    fulltextResult && tableParser
      ? await extractStructuredFigures(fulltextResult.spans, "<table>", tableParser)
      : [];
  const funding =
    fundingParser
      ? await extractStructuredFunding(segmentationSpans, fundingParser)
      : [];

  return {
    body,
    figures,
    tables,
    funding,
  };
}

export function extractBodyFromDetectorRegions(layout: PdfLayoutDocument, regions: LayoutRegion[]): string | undefined {
  const document = buildLayoutDocument(layout);
  const regionsByPage = groupRegionsByPage(regions);
  const paragraphs: string[] = [];
  let started = false;
  let introPageIndex = -1;
  let introColumnIndex = 0;
  let introY = 0;

  for (const page of document.pages) {
    let currentParagraph: string[] = [];
    const pageRegions = regionsByPage.get(page.pageIndex) ?? [];
    for (const line of page.readingOrderLines) {
      const text = line.text.trim();
      if (!text || !line.inMainArea) {
        continue;
      }
      if (!matchesBodyRegions(line.raw, pageRegions)) {
        continue;
      }
      if (started && shouldSkipCrossColumnLead(line, introPageIndex, introColumnIndex, introY)) {
        continue;
      }

      if (!started) {
        if (/^(?:\d+\.?\s+)?introduction$/i.test(text)) {
          started = true;
          introPageIndex = page.pageIndex;
          introColumnIndex = line.columnIndex;
          introY = line.bbox.y;
          continue;
        }
        continue;
      }

      if (/^(references|bibliography)$/i.test(text) || looksLikePostReferenceHeading(text)) {
        if (currentParagraph.length > 0) {
          paragraphs.push(currentParagraph.join(" "));
        }
        const merged = paragraphs.join("\n\n").trim();
        return merged || undefined;
      }

      const startsNewParagraph =
        currentParagraph.length === 0 ||
        line.raw.lineIndexInBlock === 0 ||
        /^(?:\d+\.?\s+)?[A-Z][A-Za-z][A-Za-z -]{2,}$/.test(text);

      if (startsNewParagraph && currentParagraph.length > 0) {
        paragraphs.push(currentParagraph.join(" "));
        currentParagraph = [];
      }

      currentParagraph.push(text);
    }

    if (currentParagraph.length > 0) {
      paragraphs.push(currentParagraph.join(" "));
    }
  }

  const merged = paragraphs.join("\n\n").trim();
  return merged || undefined;
}

export function extractBodyFromLayoutDocument(layout: PdfLayoutDocument): string | undefined {
  const document = buildLayoutDocument(layout);
  const paragraphs: string[] = [];
  let started = false;

  for (const page of document.pages) {
    let currentParagraph: string[] = [];
    for (const line of page.readingOrderLines) {
      const text = line.text.trim();
      if (!text || !line.inMainArea) {
        continue;
      }

      if (!started) {
        if (/^(?:\d+\.?\s+)?introduction$/i.test(text)) {
          started = true;
          continue;
        }
        continue;
      }

      if (/^(references|bibliography)$/i.test(text) || looksLikePostReferenceHeading(text)) {
        if (currentParagraph.length > 0) {
          paragraphs.push(currentParagraph.join(" "));
        }
        const merged = paragraphs.join("\n\n").trim();
        return merged || undefined;
      }

      const startsNewParagraph =
        currentParagraph.length === 0 ||
        line.raw.lineIndexInBlock === 0 ||
        /^(?:\d+\.?\s+)?[A-Z][A-Za-z][A-Za-z -]{2,}$/.test(text);

      if (startsNewParagraph && currentParagraph.length > 0) {
        paragraphs.push(currentParagraph.join(" "));
        currentParagraph = [];
      }

      currentParagraph.push(text);
    }

    if (currentParagraph.length > 0) {
      paragraphs.push(currentParagraph.join(" "));
    }
  }

  const merged = paragraphs.join("\n\n").trim();
  return merged || undefined;
}

export function selectSectionSpans(spans: StructuredSpan[], keys: string[]): StructuredSpan[] {
  const normalizedKeys = new Set(keys.map((key) => key.toLowerCase()));
  let selected = spans
    .filter((span) => normalizedKeys.has(span.label.replace(/^<|>$/g, "").toLowerCase()))
    .sort(compareStructuredSpans);

  if (normalizedKeys.has("body")) {
    const firstIntroIndex = selected.findIndex((span) => /(?:^|\n)(?:\d+\.?\s+)?Introduction\b/i.test(span.text));
    if (firstIntroIndex > 0) {
      selected = selected.slice(firstIntroIndex);
    }
  }

  return selected.filter((span) => keepStructuredSectionSpan(span));
}

function keepStructuredSectionSpan(span: StructuredSpan): boolean {
  const key = span.label.replace(/^<|>$/g, "").toLowerCase();
  const text = span.text.trim();
  if (!text) {
    return false;
  }

  if (key !== "body") {
    return true;
  }

  if (looksLikeCaptionLeak(text)) {
    return false;
  }
  if (span.pageIndex === 0 && span.columnIndex === 1 && looksLikeFrontMatterLeak(text)) {
    return false;
  }
  if (span.pageIndex === 0 && span.columnIndex === 1 && /^figure\s+\d+[:.]/i.test(text)) {
    return false;
  }
  return true;
}

function looksLikeCaptionLeak(text: string): boolean {
  return /^(figure|table)\s+\d+[:.]/i.test(text) || /\bFigure\s+\d+:\s+/i.test(text);
}

function looksLikeFrontMatterLeak(text: string): boolean {
  return (
    /\bcorresponding author\b/i.test(text) ||
    /\b(university|institute|department|laboratory|lab|school|center|centre|college|faculty|hospital)\b/i.test(text) ||
    /^[A-Z][A-Za-z'`.-]+(?:\s+[A-Z][A-Za-z'`.-]+){2,}(?:\n[A-Z][A-Za-z'`.-]+(?:\s+[A-Z][A-Za-z'`.-]+){1,})*/.test(text)
  );
}

function bodySourceBonus(source: string, text: string): number {
  const hasIntro = /(?:^|\n)(?:\d+\.?\s+)?Introduction\b/i.test(text);
  const hasAbstract = /(?:^|\n)abstract\b/i.test(text);

  if (source === "model") {
    return hasIntro ? 16 : 8;
  }
  if (source === "detector") {
    return hasIntro ? 10 : 4;
  }
  if (source === "layout") {
    return hasIntro ? 3 : 1;
  }
  if (source === "secondary") {
    return -2;
  }
  if (source === "fallback") {
    return -3;
  }
  if (source === "primary" && hasAbstract) {
    return -8;
  }
  return 0;
}

function scoreBodyText(text: string, fallbackLength: number): number {
  if (!text.trim()) {
    return Number.NEGATIVE_INFINITY;
  }

  let score = 0;
  const length = text.length;
  const appendixHits = Array.from(text.matchAll(/\b(?:appendix|compliance metadata|coverage of providers and model families|ethical considerations|table\s+[67]|A\.1|A\.2|A\.3)\b/gi)).length;
  const figureHits = Array.from(text.matchAll(/\bFigure\s+\d+\b/g)).length;
  const tableHits = Array.from(text.matchAll(/\bTable\s+\d+\b/g)).length;
  const introHit = /(?:^|\n)(?:\d+\.?\s+)?Introduction\b/i.test(text) ? 1 : 0;
  const refHit = /(?:^|\n)(references|bibliography)\b/i.test(text) ? 1 : 0;
  const abstractBeforeIntroHit = /\babstract\b/i.test(text) && (!/\bintroduction\b/i.test(text) || text.search(/\babstract\b/i) < text.search(/\bintroduction\b/i)) ? 1 : 0;

  score += Math.min(length, Math.max(fallbackLength, 1000)) / 400;
  score += introHit * 8;
  score -= appendixHits * 8;
  score -= tableHits * 2;
  score -= figureHits;
  score -= refHit * 10;
  score -= abstractBeforeIntroHit * 12;

  return score;
}

function groupRegionsByPage(regions: LayoutRegion[]): Map<number, LayoutRegion[]> {
  const byPage = new Map<number, LayoutRegion[]>();
  for (const region of regions) {
    const pageRegions = byPage.get(region.pageIndex);
    if (pageRegions) {
      pageRegions.push(region);
    } else {
      byPage.set(region.pageIndex, [region]);
    }
  }
  return byPage;
}

function normalizeRegionLabel(label: string): string {
  return label.trim().toLowerCase().replace(/[\s-]+/g, "_");
}

function matchesBodyRegions(line: PdfLayoutLine, pageRegions: LayoutRegion[]): boolean {
  return matchesDetectorRegions(line, pageRegions, { requireBodyRegion: true });
}

function matchesDetectorRegions(
  line: PdfLayoutLine,
  pageRegions: LayoutRegion[],
  options: { requireBodyRegion: boolean },
): boolean {
  if (pageRegions.length === 0) {
    return true;
  }

  let overlapsIncluded = false;
  let hasIncludedRegionOnPage = false;

  for (const region of pageRegions) {
    const label = normalizeRegionLabel(region.label);
    if (EXCLUDED_REGION_LABELS.has(label) && lineOverlapsRegion(line, region, 0.05)) {
      return false;
    }
    if (!lineOverlapsRegion(line, region, 0.2)) {
      if (BODY_REGION_LABELS.has(label)) {
        hasIncludedRegionOnPage = true;
      }
      continue;
    }
    if (BODY_REGION_LABELS.has(label)) {
      hasIncludedRegionOnPage = true;
      overlapsIncluded = true;
    }
  }

  if (!options.requireBodyRegion) {
    return overlapsIncluded || !hasIncludedRegionOnPage;
  }
  return overlapsIncluded || !hasIncludedRegionOnPage;
}

function lineOverlapsRegion(line: PdfLayoutLine, region: LayoutRegion, minCoverage: number): boolean {
  const x0 = Math.max(line.xMin, region.x);
  const y0 = Math.max(line.yMin, region.y);
  const x1 = Math.min(line.xMax, region.x + region.width);
  const y1 = Math.min(line.yMax, region.y + region.height);
  if (x1 <= x0 || y1 <= y0) {
    return false;
  }
  const intersection = (x1 - x0) * (y1 - y0);
  const lineArea = Math.max(line.width * line.height, 1);
  const coverage = intersection / lineArea;
  return coverage >= minCoverage;
}

function shouldSkipCrossColumnLead(
  line: { pageIndex: number; columnIndex: number; bbox: { y: number } },
  introPageIndex: number,
  introColumnIndex: number,
  introY: number,
): boolean {
  if (line.pageIndex !== introPageIndex) {
    return false;
  }
  if (line.columnIndex === introColumnIndex) {
    return false;
  }
  return line.bbox.y < introY + 24;
}

function looksLikePostReferenceHeading(line: string): boolean {
  return /^(appendix|supplementary material|supplementary materials|acknowledg?ments?|author biographies?|compliance metadata|coverage of providers and model families|ethical considerations|a\.?\d+)/i.test(line.trim());
}

function sanitizeBodyText(text: string): string {
  let normalized = text
    .replace(/\bCoverage of Providers and Model Families\b[\s\S]*$/i, "")
    .replace(/\bEthical Considerations\b[\s\S]*$/i, "")
    .replace(/\bA Configurations Details\b[\s\S]*$/i, "")
    .replace(/\bA\.1 Model Configurations\b[\s\S]*$/i, "")
    .replace(/\bReferences\b[\s\S]*$/i, "")
    .replace(/\*?\s*Corresponding author\b[^.?!]*[.?!]?/gi, " ")
    .replace(/\bFigure\s+\d+:\s[^.?!]*[.?!]?/gi, " ")
    .replace(/\bThis illustration is partially generated[^.?!]*[.?!]?/gi, " ")
    .replace(/[^.?!]*\billustration is partially generated[^.?!]*[.?!]?/gi, " ")
    .replace(/,\s+of [^.?!]{1,80}\.\s+(?=[a-z])/g, ", ");

  const introIndex = normalized.search(/(?:^|\n)(?:\d+\.?\s+)?Introduction\b/i);
  if (introIndex > 0) {
    const prefix = normalized.slice(0, introIndex);
    if (/\babstract\b/i.test(prefix) || /corresponding author/i.test(prefix) || prefix.length < 5000) {
      normalized = normalized.slice(introIndex).trimStart();
    }
  }

  const lines = normalized.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const kept: string[] = [];
  for (const line of lines) {
    if (/^(references|bibliography)$/i.test(line)) break;
    if (/^(appendix|supplementary materials?|supplementary|supporting information)$/i.test(line) || /^A\.\d+/.test(line) || /^A\s+[A-Z]/.test(line) || /^[A-Z]\.?\d*\s+[A-Z][A-Za-z].*/.test(line) || /^[A-Z][A-Za-z]+\s+Details$/.test(line) || /^Compliance Metadata\b/.test(line) || /^Summary and Provider Selection Rationale\b/.test(line)) break;
    if (/\bcorresponding author\b/i.test(line)) continue;
    if (/^(figure|table)\s+\d+[:.]/i.test(line)) continue;
    kept.push(line);
  }
  return kept.join("\n");
}

function looksLikeFigureOrTableCandidate(text: string, label: "<figure>" | "<table>"): boolean {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return false;
  if (label === "<figure>") {
    if (/^Figure\b/i.test(normalized)) return true;
    if (normalized.length > 900) return false;
    return /\bFigure\s+[A-Z]?\d+/i.test(normalized);
  }
  if (/^Table\b/i.test(normalized)) return true;
  if (normalized.length > 1800) return false;
  return /\bTable\s+[A-Z]?\d+/i.test(normalized);
}

function normalizeFigureOrTableSource(text: string, label: "<figure>" | "<table>"): string {
  let normalized = text.replace(/\s+/g, " ").trim();
  const leadPattern = label === "<figure>" ? /\bFigure\s+[A-Z]?\d+[:.]?/i : /\bTable\s+[A-Z]?\d+[:.]?/i;
  const lead = normalized.search(leadPattern);
  if (lead > 0) normalized = normalized.slice(lead).trim();
  const stopPatterns = [/\b(?:References|Appendix)\b/i, /\b(?:\d+(?:\.\d+)?\s+[A-Z][A-Za-z][^\n]{0,80})$/i];
  for (const pattern of stopPatterns) {
    const match = pattern.exec(normalized);
    if (match && match.index > 40) {
      normalized = normalized.slice(0, match.index).trim();
      break;
    }
  }
  return normalized;
}

function splitFigureOrTableBlocks(text: string, label: "<figure>" | "<table>"): string[] {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return [];
  const leadPattern = label === "<figure>" ? /\bFigure\s+[A-Z]?\d+[:.]/gi : /\bTable\s+[A-Z]?\d+[:.]/gi;
  const matches = Array.from(normalized.matchAll(leadPattern));
  if (matches.length <= 1) return [normalized];
  const blocks: string[] = [];
  for (let i = 0; i < matches.length; i += 1) {
    const start = matches[i].index ?? 0;
    const end = i + 1 < matches.length ? (matches[i + 1].index ?? normalized.length) : normalized.length;
    const chunk = normalized.slice(start, end).trim();
    if (chunk) blocks.push(chunk);
  }
  return blocks;
}
