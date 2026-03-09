import { LayoutRegion } from "./types.js";
import { PdfLayoutDocument, PdfLayoutLine } from "./pdf_layout.js";
import { buildLayoutDocument } from "./layout_document.js";
import { trimReferenceLead, trimReferenceTail } from "./reference_cleanup_pipeline.js";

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

export function extractReferencesFromDetectorRegions(layout: PdfLayoutDocument, regions: LayoutRegion[]): string | undefined {
  const document = buildLayoutDocument(layout);
  const regionsByPage = groupRegionsByPage(regions);
  let referencePageIndex = -1;
  let referenceColumnIndex = 0;
  let referenceY = 0;

  for (const page of document.pages) {
    const heading = page.lines.find((line) => /^(references|bibliography)$/i.test(line.text.trim()));
    if (heading) {
      referencePageIndex = page.pageIndex;
      referenceColumnIndex = heading.columnIndex;
      referenceY = heading.bbox.y;
      break;
    }
  }

  if (referencePageIndex === -1) {
    return undefined;
  }

  const collectedPages: string[] = [];
  for (const page of document.pages.slice(referencePageIndex)) {
    const pageRegions = regionsByPage.get(page.pageIndex) ?? [];
    const columns = Array.from({ length: Math.max(page.columnCount, 1) }, (_unused, index) => index);
    const columnOrder = page.pageIndex === referencePageIndex ? columns.filter((index) => index === referenceColumnIndex) : columns;
    const pageLines: string[] = [];

    for (const columnIndex of columnOrder) {
      const columnLines = page.readingOrderLines.filter((line) => {
        if (!line.inMainArea || line.columnIndex !== columnIndex) return false;
        if (page.pageIndex === referencePageIndex && columnIndex === referenceColumnIndex && line.bbox.y <= referenceY + 2) return false;
        if (!line.text.trim()) return false;
        return matchesReferenceRegions(line.raw, pageRegions);
      });

      const trimmed = trimReferenceLayoutLines(columnLines);
      if (trimmed.length === 0) continue;
      pageLines.push(...trimmed.map((line) => line.text.trim()));
    }

    if (pageLines.length > 0) collectedPages.push(pageLines.join("\n"));
    if (page.readingOrderLines.some((line) => line.inMainArea && looksLikePostReferenceHeading(line.text.trim()))) break;
  }

  return finalizeExtractedReferencesText(collectedPages.join("\n"));
}

export function extractReferencesFromLayoutText(layoutText: string): string | undefined {
  const pages = layoutText.split("\f");
  const collectedPages: string[] = [];
  let inReferences = false;

  for (const page of pages) {
    const rawLines = page.split(/\r?\n/);
    const lines = rawLines.map((line) => line.replace(/\s+$/, ""));
    const referenceIndex = lines.findIndex((line) => /\bReferences\b/i.test(line));

    if (!inReferences) {
      if (referenceIndex === -1) continue;
      inReferences = true;
      const rebuilt = rebuildTwoColumnPage(lines.slice(referenceIndex + 1));
      if (rebuilt) collectedPages.push(rebuilt);
      continue;
    }

    if (lines.some((line) => looksLikePostReferenceHeading(line.trim()))) break;
    const rebuilt = rebuildTwoColumnPage(lines);
    if (rebuilt) collectedPages.push(rebuilt);
  }

  return finalizeExtractedReferencesText(collectedPages.join("\n"));
}

export function extractReferencesFromBboxLayout(layout: PdfLayoutDocument): string | undefined {
  let referencePageIndex = -1;
  let referenceLineIndex = -1;
  let referenceHeading: PdfLayoutLine | null = null;

  for (const page of layout.pages) {
    const idx = page.lines.findIndex((line) => /^(references|bibliography)$/i.test(line.text.trim()));
    if (idx !== -1) {
      referencePageIndex = page.pageIndex;
      referenceLineIndex = idx;
      referenceHeading = page.lines[idx];
      break;
    }
  }

  if (referencePageIndex === -1) return undefined;

  const collectedPages: string[] = [];
  for (const page of layout.pages.slice(referencePageIndex)) {
    let lines = page.pageIndex === referencePageIndex ? page.lines.slice(referenceLineIndex + 1) : page.lines.slice();
    if (page.pageIndex === referencePageIndex && referenceHeading) {
      lines = restrictToReferenceStartColumn(lines, referenceHeading, page.width);
    }
    const rebuilt = rebuildReferencePageFromBbox(lines, page.width);
    if (rebuilt) collectedPages.push(rebuilt);
    if (lines.some((line) => looksLikePostReferenceHeading(line.text.trim()))) break;
  }

  return finalizeExtractedReferencesText(collectedPages.join("\n"));
}

export function extractReferencesFromLayoutDocument(layout: PdfLayoutDocument): string | undefined {
  const document = buildLayoutDocument(layout);
  let referencePageIndex = -1;
  let referenceColumnIndex = 0;
  let referenceY = 0;

  for (const page of document.pages) {
    const heading = page.lines.find((line) => /^(references|bibliography)$/i.test(line.text.trim()));
    if (heading) {
      referencePageIndex = page.pageIndex;
      referenceColumnIndex = heading.columnIndex;
      referenceY = heading.bbox.y;
      break;
    }
  }

  if (referencePageIndex === -1) return undefined;

  const collectedPages: string[] = [];
  for (const page of document.pages.slice(referencePageIndex)) {
    const columns = Array.from({ length: Math.max(page.columnCount, 1) }, (_unused, index) => index);
    const columnOrder = page.pageIndex === referencePageIndex ? columns.filter((index) => index === referenceColumnIndex) : columns;
    const pageLines: string[] = [];

    for (const columnIndex of columnOrder) {
      const columnLines = page.readingOrderLines.filter((line) => {
        if (!line.inMainArea) return false;
        if (line.columnIndex !== columnIndex) return false;
        if (page.pageIndex === referencePageIndex && columnIndex === referenceColumnIndex && line.bbox.y <= referenceY + 2) return false;
        return line.text.trim().length > 0;
      });

      const trimmed = trimReferenceLayoutLines(columnLines);
      if (trimmed.length === 0) continue;
      pageLines.push(...trimmed.map((line) => line.text.trim()));
    }

    if (pageLines.length > 0) collectedPages.push(pageLines.join("\n"));
    if (page.readingOrderLines.some((line) => line.inMainArea && looksLikePostReferenceHeading(line.text.trim()))) break;
  }

  return finalizeExtractedReferencesText(collectedPages.join("\n"));
}

export function extractReferencesTextFromPlain(lines: string[]): string | undefined {
  const index = lines.findIndex((line) => /^(references|bibliography)$/i.test(line));
  if (index === -1) return undefined;
  return trimReferenceLead(trimReferenceTail(lines.slice(index + 1))).join("\n");
}

function groupRegionsByPage(regions: LayoutRegion[]): Map<number, LayoutRegion[]> {
  const byPage = new Map<number, LayoutRegion[]>();
  for (const region of regions) {
    const pageRegions = byPage.get(region.pageIndex);
    if (pageRegions) pageRegions.push(region);
    else byPage.set(region.pageIndex, [region]);
  }
  return byPage;
}

function normalizeRegionLabel(label: string): string {
  return label.trim().toLowerCase().replace(/[\s-]+/g, "_");
}

function matchesReferenceRegions(line: PdfLayoutLine, pageRegions: LayoutRegion[]): boolean {
  if (pageRegions.length === 0) return true;

  let overlapsIncluded = false;
  let hasIncludedRegionOnPage = false;
  for (const region of pageRegions) {
    const label = normalizeRegionLabel(region.label);
    if (EXCLUDED_REGION_LABELS.has(label) && lineOverlapsRegion(line, region, 0.05)) return false;
    if (!lineOverlapsRegion(line, region, 0.2)) {
      if (BODY_REGION_LABELS.has(label)) hasIncludedRegionOnPage = true;
      continue;
    }
    if (BODY_REGION_LABELS.has(label)) {
      hasIncludedRegionOnPage = true;
      overlapsIncluded = true;
    }
  }

  return overlapsIncluded || !hasIncludedRegionOnPage;
}

function lineOverlapsRegion(line: PdfLayoutLine, region: LayoutRegion, minCoverage: number): boolean {
  const x0 = Math.max(line.xMin, region.x);
  const y0 = Math.max(line.yMin, region.y);
  const x1 = Math.min(line.xMax, region.x + region.width);
  const y1 = Math.min(line.yMax, region.y + region.height);
  if (x1 <= x0 || y1 <= y0) return false;
  const intersection = (x1 - x0) * (y1 - y0);
  const lineArea = Math.max(line.width * line.height, 1);
  return intersection / lineArea >= minCoverage;
}

function restrictToReferenceStartColumn(lines: PdfLayoutLine[], heading: PdfLayoutLine, pageWidth: number): PdfLayoutLine[] {
  const headingCenter = (heading.xMin + heading.xMax) / 2;
  const isLeftColumn = headingCenter < pageWidth / 2;
  return lines.filter((line) => {
    const center = (line.xMin + line.xMax) / 2;
    return isLeftColumn ? center < pageWidth / 2 : center >= pageWidth / 2;
  });
}

function rebuildTwoColumnPage(lines: string[]): string {
  const collected: string[] = [];
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, "");
    if (!line.trim()) continue;

    const parts = splitTwoColumnLine(line);
    if (parts) {
      if (looksLikePostReferenceHeading(parts.left)) break;
      if (parts.left.trim()) collected.push(parts.left.trim());
      if (looksLikePostReferenceHeading(parts.right)) break;
      if (parts.right.trim()) collected.push(parts.right.trim());
      continue;
    }

    if (looksLikePostReferenceHeading(line.trim())) break;
    collected.push(line.trim());
  }
  return trimReferenceLead(trimReferenceTail(collected)).join("\n");
}

function splitTwoColumnLine(line: string): { left: string; right: string } | undefined {
  const match = line.match(/^(.*?\S)\s{8,}(\S.*)$/);
  if (!match) return undefined;
  return { left: match[1], right: match[2] };
}

function rebuildReferencePageFromBbox(lines: PdfLayoutLine[], pageWidth: number): string {
  const left: PdfLayoutLine[] = [];
  const right: PdfLayoutLine[] = [];
  for (const line of lines) {
    const center = (line.xMin + line.xMax) / 2;
    if (center < pageWidth / 2) left.push(line);
    else right.push(line);
  }

  const ordered = [
    ...trimReferenceLayoutLines(left).map((line) => line.text.trim()),
    ...trimReferenceLayoutLines(right).map((line) => line.text.trim()),
  ].filter(Boolean);
  return trimReferenceLead(trimReferenceTail(ordered)).join("\n");
}

function trimReferenceLayoutLines<T extends { text: string }>(lines: T[]): T[] {
  const trimmed: T[] = [];
  let started = false;
  for (const line of lines) {
    const text = line.text.trim();
    if (!text) continue;
    if (!started && looksLikePostReferenceHeading(text)) continue;
    started = true;
    if (started && looksLikePostReferenceHeading(text)) break;
    trimmed.push(line);
  }
  return trimmed;
}

function looksLikePostReferenceHeading(line: string): boolean {
  return /^(appendix|supplementary materials?|supplementary|supporting information)$/i.test(line) || /^A\.\d+/.test(line) || /^A\s+[A-Z]/.test(line) || /^[A-Z]\.?\d*\s+[A-Z][A-Za-z].*/.test(line) || /^[A-Z][A-Za-z]+\s+Details$/.test(line) || /^Compliance Metadata\b/.test(line) || /^Summary and Provider Selection Rationale\b/.test(line);
}

function finalizeExtractedReferencesText(text: string): string | undefined {
  const merged = text.trim();
  if (!merged) return undefined;
  const trimmed = trimReferenceLead(
    merged
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean),
  ).join("\n");
  return trimmed || merged;
}
