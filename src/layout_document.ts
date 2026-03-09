import { PdfLayoutBlock, PdfLayoutDocument, PdfLayoutLine, PdfLayoutPage, PdfLayoutWord } from "./pdf_layout.js";

export interface LayoutBoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LayoutToken {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize: number;
  page: number;
  blockIndex: number;
  lineIndex: number;
  columnIndex: number;
  offset: number;
  newLineAfter: boolean;
  bold: boolean;
  italic: boolean;
  rotation: boolean;
}

export interface LayoutLine {
  text: string;
  bbox: LayoutBoundingBox;
  tokens: LayoutToken[];
  pageIndex: number;
  blockIndex: number;
  lineIndex: number;
  lineIndexInPage: number;
  lineIndexInBlock: number;
  columnIndex: number;
  inMainArea: boolean;
  indentRatio: number;
  centered: boolean;
  averageTokenHeight: number;
  fontSize: number;
  raw: PdfLayoutLine;
}

export interface LayoutBlock {
  bbox: LayoutBoundingBox;
  pageIndex: number;
  blockIndex: number;
  flowIndex: number;
  columnIndex: number;
  inMainArea: boolean;
  fontSize: number;
  characterDensity: number;
  lines: LayoutLine[];
  raw: PdfLayoutBlock;
}

export interface LayoutPage {
  width: number;
  height: number;
  pageIndex: number;
  mainArea: LayoutBoundingBox;
  columnCount: number;
  columnBoundaries: number[];
  blocks: LayoutBlock[];
  lines: LayoutLine[];
  readingOrderLines: LayoutLine[];
  raw: PdfLayoutPage;
}

export interface LayoutDocument {
  pages: LayoutPage[];
  lines: LayoutLine[];
  tokens: LayoutToken[];
  raw: PdfLayoutDocument;
}

export function buildLayoutDocument(layout: PdfLayoutDocument): LayoutDocument {
  const pages: LayoutPage[] = [];
  const lines: LayoutLine[] = [];
  const tokens: LayoutToken[] = [];
  let tokenOffset = 0;

  for (const rawPage of layout.pages) {
    const pageLines = rawPage.lines.filter((line) => !line.isVertical && line.words.length > 0);
    const pageBlocks = rawPage.blocks.filter((block) => block.lines.some((line) => !line.isVertical && line.words.length > 0));
    const columnBoundaries = inferColumnBoundaries(rawPage, pageBlocks, pageLines);
    const mainArea = inferMainArea(rawPage, pageLines);
    const blockColumn = new Map<number, number>();
    for (const block of pageBlocks) {
      blockColumn.set(block.blockIndex, resolveColumnIndex(columnBoundaries, centerOf(block.xMin, block.xMax)));
    }

    const normalizedBlocks: LayoutBlock[] = [];
    const normalizedLines: LayoutLine[] = [];

    for (const block of pageBlocks) {
      const columnIndex = blockColumn.get(block.blockIndex) ?? 0;
      const blockInMainArea = bboxOverlapsMainArea(toBox(block.xMin, block.yMin, block.xMax, block.yMax), mainArea);
      const blockLinesNormalized: LayoutLine[] = [];

      for (const rawLine of block.lines) {
        if (rawLine.isVertical || rawLine.words.length === 0 || !rawLine.text.trim()) {
          continue;
        }
        const tokenEntries = rawLine.words.map((word, wordIndex) => {
          const fontSize = word.fontSize ?? rawLine.fontSize ?? Math.max(word.yMax - word.yMin, 1);
          const token: LayoutToken = {
            text: word.text,
            x: word.xMin,
            y: word.yMin,
            width: Math.max(word.xMax - word.xMin, 0),
            height: Math.max(word.yMax - word.yMin, 0),
            fontSize,
            page: rawLine.pageIndex,
            blockIndex: rawLine.blockIndex,
            lineIndex: rawLine.lineIndex,
            columnIndex,
            offset: tokenOffset + wordIndex,
            newLineAfter: wordIndex === rawLine.words.length - 1,
            bold: /bold/i.test(word.fontWeight ?? rawLine.fontWeight ?? ""),
            italic: /italic|oblique/i.test(word.fontStyle ?? rawLine.fontStyle ?? ""),
            rotation: rawLine.isVertical,
          };
          return token;
        });
        tokenOffset += tokenEntries.length;

        const lineBox = toBox(rawLine.xMin, rawLine.yMin, rawLine.xMax, rawLine.yMax);
        const averageTokenHeight =
          tokenEntries.reduce((sum, token) => sum + token.height, 0) / Math.max(tokenEntries.length, 1);
        const fontSize =
          rawLine.fontSize ??
          tokenEntries.reduce((sum, token) => sum + token.fontSize, 0) / Math.max(tokenEntries.length, 1);
        const indentRatio = rawPage.width > 0 ? rawLine.xMin / rawPage.width : 0;
        const centered = Math.abs(centerOf(rawLine.xMin, rawLine.xMax) - rawPage.width / 2) <= Math.max(12, rawPage.width * 0.08);
        const lineInMainArea = bboxOverlapsMainArea(lineBox, mainArea);

        const normalizedLine: LayoutLine = {
          text: rawLine.text,
          bbox: lineBox,
          tokens: tokenEntries,
          pageIndex: rawLine.pageIndex,
          blockIndex: rawLine.blockIndex,
          lineIndex: rawLine.lineIndex,
          lineIndexInPage: rawLine.lineIndexInPage,
          lineIndexInBlock: rawLine.lineIndexInBlock,
          columnIndex,
          inMainArea: lineInMainArea,
          indentRatio,
          centered,
          averageTokenHeight,
          fontSize,
          raw: rawLine,
        };

        tokens.push(...tokenEntries);
        lines.push(normalizedLine);
        normalizedLines.push(normalizedLine);
        blockLinesNormalized.push(normalizedLine);
      }

      if (blockLinesNormalized.length === 0) {
        continue;
      }

      const blockBox = toBox(block.xMin, block.yMin, block.xMax, block.yMax);
      const totalChars = blockLinesNormalized.reduce((sum, line) => sum + line.text.trim().length, 0);
      const area = Math.max(blockBox.width * blockBox.height, 1);
      const blockFontSize =
        blockLinesNormalized.reduce((sum, line) => sum + line.fontSize, 0) / Math.max(blockLinesNormalized.length, 1);

      normalizedBlocks.push({
        bbox: blockBox,
        pageIndex: block.pageIndex,
        blockIndex: block.blockIndex,
        flowIndex: block.flowIndex,
        columnIndex,
        inMainArea: blockInMainArea,
        fontSize: blockFontSize,
        characterDensity: totalChars / area,
        lines: blockLinesNormalized,
        raw: block,
      });
    }

    const readingOrderLines = normalizedLines
      .slice()
      .sort((a, b) => a.columnIndex - b.columnIndex || a.bbox.y - b.bbox.y || a.bbox.x - b.bbox.x);

    pages.push({
      width: rawPage.width,
      height: rawPage.height,
      pageIndex: rawPage.pageIndex,
      mainArea,
      columnCount: Math.max(1, columnBoundaries.length + 1),
      columnBoundaries,
      blocks: normalizedBlocks,
      lines: normalizedLines,
      readingOrderLines,
      raw: rawPage,
    });
  }

  return { pages, lines, tokens, raw: layout };
}

function inferColumnBoundaries(page: PdfLayoutPage, blocks: PdfLayoutBlock[], lines: PdfLayoutLine[]): number[] {
  if (blocks.length < 2 || page.width <= 0) {
    return inferColumnBoundariesFromLines(page, lines);
  }

  const candidates = blocks
    .map((block) => ({
      centerX: centerOf(block.xMin, block.xMax),
      width: Math.max(block.xMax - block.xMin, 0),
      lines: block.lines.length,
    }))
    .filter((block) => block.width < page.width * 0.8 && block.lines > 0)
    .sort((a, b) => a.centerX - b.centerX);

  if (candidates.length < 2) {
    return inferColumnBoundariesFromLines(page, lines);
  }

  let bestGap = 0;
  let bestBoundary = 0;
  for (let index = 1; index < candidates.length; index += 1) {
    const gap = candidates[index].centerX - candidates[index - 1].centerX;
    if (gap > bestGap) {
      bestGap = gap;
      bestBoundary = (candidates[index].centerX + candidates[index - 1].centerX) / 2;
    }
  }

  if (bestGap < page.width * 0.18) {
    return inferColumnBoundariesFromLines(page, lines);
  }

  const leftCount = candidates.filter((block) => block.centerX < bestBoundary).length;
  const rightCount = candidates.length - leftCount;
  if (leftCount < 1 || rightCount < 1) {
    return inferColumnBoundariesFromLines(page, lines);
  }

  return [bestBoundary];
}

function inferColumnBoundariesFromLines(page: PdfLayoutPage, lines: PdfLayoutLine[]): number[] {
  if (page.width <= 0) {
    return [];
  }

  const candidates = lines
    .filter((line) => !line.isVertical && line.words.length > 0 && line.width < page.width * 0.72 && line.text.trim().length > 2)
    .map((line) => ({
      anchor: line.xMin,
      width: line.width,
    }))
    .sort((a, b) => a.anchor - b.anchor);

  if (candidates.length < 8) {
    return [];
  }

  let bestGap = 0;
  let bestBoundary = 0;
  for (let index = 1; index < candidates.length; index += 1) {
    const gap = candidates[index].anchor - candidates[index - 1].anchor;
    if (gap > bestGap) {
      bestGap = gap;
      bestBoundary = (candidates[index].anchor + candidates[index - 1].anchor) / 2;
    }
  }

  if (bestGap < page.width * 0.12) {
    return [];
  }

  const leftCount = candidates.filter((line) => line.anchor < bestBoundary).length;
  const rightCount = candidates.length - leftCount;
  if (leftCount < 4 || rightCount < 4) {
    return [];
  }

  return [bestBoundary];
}

function inferMainArea(page: PdfLayoutPage, lines: PdfLayoutLine[]): LayoutBoundingBox {
  const candidates = lines.filter((line) => {
    const trimmed = line.text.trim();
    return (
      trimmed.length > 2 &&
      !/^(arxiv:|page \d+|\d+)$/.test(trimmed) &&
      line.width > page.width * 0.08
    );
  });

  if (candidates.length === 0) {
    return {
      x: page.width * 0.05,
      y: page.height * 0.07,
      width: page.width * 0.9,
      height: page.height * 0.86,
    };
  }

  const xValues = candidates.flatMap((line) => [line.xMin, line.xMax]).sort((a, b) => a - b);
  const yValues = candidates.flatMap((line) => [line.yMin, line.yMax]).sort((a, b) => a - b);
  const x0 = percentile(xValues, 0.08);
  const x1 = percentile(xValues, 0.92);
  const y0 = percentile(yValues, 0.08);
  const y1 = percentile(yValues, 0.92);

  return {
    x: Math.max(0, Math.min(x0, page.width * 0.1)),
    y: Math.max(0, Math.min(y0, page.height * 0.12)),
    width: Math.max(1, Math.min(page.width, Math.max(x1, page.width * 0.9)) - Math.max(0, Math.min(x0, page.width * 0.1))),
    height: Math.max(1, Math.min(page.height, Math.max(y1, page.height * 0.9)) - Math.max(0, Math.min(y0, page.height * 0.12))),
  };
}

function percentile(values: number[], ratio: number): number {
  if (values.length === 0) {
    return 0;
  }
  const index = Math.max(0, Math.min(values.length - 1, Math.round((values.length - 1) * ratio)));
  return values[index];
}

function resolveColumnIndex(boundaries: number[], centerX: number): number {
  for (let index = 0; index < boundaries.length; index += 1) {
    if (centerX < boundaries[index]) {
      return index;
    }
  }
  return boundaries.length;
}

function bboxOverlapsMainArea(box: LayoutBoundingBox, mainArea: LayoutBoundingBox): boolean {
  const x0 = Math.max(box.x, mainArea.x);
  const y0 = Math.max(box.y, mainArea.y);
  const x1 = Math.min(box.x + box.width, mainArea.x + mainArea.width);
  const y1 = Math.min(box.y + box.height, mainArea.y + mainArea.height);
  return x1 > x0 && y1 > y0;
}

function toBox(xMin: number, yMin: number, xMax: number, yMax: number): LayoutBoundingBox {
  return {
    x: xMin,
    y: yMin,
    width: Math.max(xMax - xMin, 0),
    height: Math.max(yMax - yMin, 0),
  };
}

function centerOf(min: number, max: number): number {
  return min + Math.max(max - min, 0) / 2;
}

export function layoutWordsToSpans(words: PdfLayoutWord[]): Array<{ text: string; start: number }> {
  let cursor = 0;
  return words.map((word, index) => {
    const span = { text: word.text, start: cursor };
    cursor += word.text.length;
    if (index < words.length - 1) {
      cursor += 1;
    }
    return span;
  });
}
