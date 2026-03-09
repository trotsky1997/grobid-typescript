import { buildLayoutDocument, LayoutDocument, LayoutLine, LayoutToken } from "./layout_document.js";
import { PdfLayoutDocument } from "./pdf_layout.js";
import { CompiledOnnxMetadata, SequenceItemOrigin, StructuredSpan } from "./types.js";

const POSITION_BINS = 12;
const TOKEN_RE = /https?:\/\/\S+|www\.\S+|[\w]+(?:[.'’`-][\w]+)*|[^\s]/g;
const PUNCT_RE = /^[,:;?.]+$/;
const ALL_DIGIT_RE = /^\d+$/;
const ANY_DIGIT_RE = /\d/;
const CALL_OUT_NUMBER_RE = /^\[?\d+(?:[-,]\d+)*\]?$/;
const CALL_OUT_AUTHOR_RE = /^\(?[A-Z][A-Za-z'`.-]+(?:\s+et\s+al\.)?(?:,?\s+(?:19|20)\d{2}[a-z]?)\)?$/;

export interface FulltextFeatureGeneratorOutput {
  tokens: string[];
  rawFeaturesByToken: string[][];
  featureColumnsByToken: string[][];
  origins?: SequenceItemOrigin[];
}

interface TokenEntry {
  token: LayoutToken;
  line: LayoutLine;
  pageHeight: number;
  pageIndex: number;
  blockIndex: number;
  lineIndexInPage: number;
  isBlockStart: boolean;
  isBlockEnd: boolean;
  isLineStart: boolean;
  isLineEnd: boolean;
  alignmentStatus: string;
  bitmapAround: boolean;
  calloutType: string;
  calloutKnown: boolean;
  superscript: boolean;
  relativeDocumentPosition: number;
  relativePagePosition: number;
}

export class FulltextFeatureGenerator {
  async buildConcreteFeatures(
    text: string,
    metadata: CompiledOnnxMetadata,
  ): Promise<FulltextFeatureGeneratorOutput> {
    const rows = buildFallbackRows(text);
    const rawFeaturesByToken = rows.map((_, index, allRows) =>
      expandUnaryTemplates(allRows.map((row) => row.columns), index, metadata.templates),
    );
    return {
      tokens: rows.map((row) => row.token),
      rawFeaturesByToken,
      featureColumnsByToken: rows.map((row) => row.columns),
      origins: rows.map((row) => row.origin),
    };
  }

  async buildConcreteFeaturesFromLayout(
    layout: PdfLayoutDocument,
    metadata: CompiledOnnxMetadata,
    selectedSpans?: StructuredSpan[],
  ): Promise<FulltextFeatureGeneratorOutput> {
    const normalized = buildLayoutDocument(layout);
    const selectedLines = selectCandidateLines(normalized, selectedSpans);
    const entries = buildTokenEntries(normalized, selectedLines);
    const rows = materializeFeatureRows(entries);
    const rawFeaturesByToken = rows.map((_, index, allRows) =>
      expandUnaryTemplates(allRows.map((row) => row.columns), index, metadata.templates),
    );
    return {
      tokens: rows.map((row) => row.token),
      rawFeaturesByToken,
      featureColumnsByToken: rows.map((row) => row.columns),
      origins: rows.map((row) => row.origin),
    };
  }
}

function selectCandidateLines(layout: LayoutDocument, selectedSpans?: StructuredSpan[]): LayoutLine[] {
  const spanSelected = selectedSpans && selectedSpans.length > 0 ? filterLinesBySpans(layout, selectedSpans) : [];
  if (spanSelected.length > 0) {
    return spanSelected;
  }

  const lines = layout.pages.flatMap((page) => page.readingOrderLines)
    .filter((line) => line.inMainArea && line.text.trim())
    .filter((line) => !/^(references|bibliography)$/i.test(line.text.trim()));

  const introIndex = lines.findIndex((line) => /^(?:\d+\.?\s+)?Introduction\b/i.test(line.text.trim()));
  const refsIndex = lines.findIndex((line) => /^(references|bibliography)$/i.test(line.text.trim()));
  const sliced = lines.slice(introIndex >= 0 ? introIndex : 0, refsIndex >= 0 ? refsIndex : undefined);
  return sliced.length > 0 ? sliced : lines;
}

function filterLinesBySpans(layout: LayoutDocument, spans: StructuredSpan[]): LayoutLine[] {
  const selected = layout.pages.flatMap((page) => page.readingOrderLines).filter((line) =>
    spans.some((span) => lineFallsWithinSpan(line, span)),
  );
  return dedupeLines(selected);
}

function lineFallsWithinSpan(line: LayoutLine, span: StructuredSpan): boolean {
  const startPage = span.pageIndex;
  const endPage = span.pageEndIndex ?? span.pageIndex;
  const startLine = span.lineIndex;
  const endLine = span.lineEndIndex ?? span.lineIndex;
  if (startPage === undefined || startLine === undefined) {
    return false;
  }
  if (line.pageIndex < startPage || (endPage !== undefined && line.pageIndex > endPage)) {
    return false;
  }
  if (line.pageIndex === startPage && line.lineIndexInPage < startLine) {
    return false;
  }
  if (endPage !== undefined && line.pageIndex === endPage && endLine !== undefined && line.lineIndexInPage > endLine) {
    return false;
  }
  if (span.columnIndex !== undefined && line.pageIndex === startPage && line.columnIndex !== span.columnIndex) {
    return false;
  }
  if (span.columnEndIndex !== undefined && endPage !== undefined && line.pageIndex === endPage && line.columnIndex !== span.columnEndIndex) {
    return false;
  }
  return true;
}

function dedupeLines(lines: LayoutLine[]): LayoutLine[] {
  const seen = new Set<string>();
  const out: LayoutLine[] = [];
  for (const line of lines) {
    const key = `${line.pageIndex}:${line.lineIndexInPage}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(line);
  }
  return out.sort((a, b) => a.pageIndex - b.pageIndex || a.columnIndex - b.columnIndex || a.lineIndexInPage - b.lineIndexInPage);
}

function buildTokenEntries(layout: LayoutDocument, lines: LayoutLine[]): TokenEntry[] {
  const orderedLines = dedupeLines(lines);
  const tokens: TokenEntry[] = [];
  const totalChars = orderedLines.reduce((sum, line) => sum + line.tokens.reduce((acc, token) => acc + token.text.length, 0), 0) || 1;
  let seenChars = 0;

  for (const line of orderedLines) {
    const page = layout.pages[line.pageIndex];
    for (let index = 0; index < line.tokens.length; index += 1) {
      const token = line.tokens[index];
      const text = token.text.trim();
      if (!text) {
        continue;
      }
      const calloutType = inferCalloutType(text);
      tokens.push({
        token,
        line,
        pageHeight: page?.height ?? 1,
        pageIndex: line.pageIndex,
        blockIndex: line.blockIndex,
        lineIndexInPage: line.lineIndexInPage,
        isBlockStart: index === 0 && isFirstTokenInSelectedBlock(orderedLines, line),
        isBlockEnd: index === line.tokens.length - 1 && isLastTokenInSelectedBlock(orderedLines, line),
        isLineStart: index === 0,
        isLineEnd: index === line.tokens.length - 1,
        alignmentStatus: line.centered ? "CENTERED" : line.indentRatio > 0.12 ? "LINEINDENT" : "ALIGNEDLEFT",
        bitmapAround: false,
        calloutType,
        calloutKnown: calloutType !== "UNKNOWN",
        superscript: false,
        relativeDocumentPosition: linearScaling(seenChars, totalChars, POSITION_BINS),
        relativePagePosition: linearScaling(token.y, page?.height ?? 1, POSITION_BINS),
      });
      seenChars += text.length;
    }
  }

  return tokens;
}

function isFirstTokenInSelectedBlock(lines: LayoutLine[], candidate: LayoutLine): boolean {
  return !lines.some((line) => line.pageIndex === candidate.pageIndex && line.blockIndex === candidate.blockIndex && line.lineIndexInBlock < candidate.lineIndexInBlock);
}

function isLastTokenInSelectedBlock(lines: LayoutLine[], candidate: LayoutLine): boolean {
  return !lines.some((line) => line.pageIndex === candidate.pageIndex && line.blockIndex === candidate.blockIndex && line.lineIndexInBlock > candidate.lineIndexInBlock);
}

function materializeFeatureRows(entries: TokenEntry[]): Array<{ token: string; columns: string[]; origin: SequenceItemOrigin }> {
  let currentFont = "";
  let currentFontSize = -1;

  return entries.map((entry) => {
    const text = entry.token.text.trim();
    const fontName = `${entry.token.bold ? "bold-" : ""}${entry.token.italic ? "italic-" : ""}${entry.line.fontSize}`;
    const fontStatus = !currentFont || currentFont !== fontName ? "NEWFONT" : "SAMEFONT";
    const fontSize = currentFontSize === -1
      ? "HIGHERFONT"
      : entry.token.fontSize > currentFontSize
        ? "HIGHERFONT"
        : entry.token.fontSize < currentFontSize
          ? "LOWERFONT"
          : "SAMEFONTSIZE";
    currentFont = fontName;
    currentFontSize = entry.token.fontSize;

    const digit = ALL_DIGIT_RE.test(text) ? "ALLDIGIT" : ANY_DIGIT_RE.test(text) ? "CONTAINSDIGITS" : "NODIGIT";
    const caps = digit === "ALLDIGIT" ? "NOCAPS" : capitalization(text);

    return {
      token: text,
      columns: [
        text,
        text.toLowerCase(),
        prefix(text, 1),
        prefix(text, 2),
        prefix(text, 3),
        prefix(text, 4),
        suffix(text, 1),
        suffix(text, 2),
        suffix(text, 3),
        suffix(text, 4),
        entry.isBlockStart ? "BLOCKSTART" : entry.isBlockEnd ? "BLOCKEND" : "BLOCKIN",
        entry.isLineStart ? "LINESTART" : entry.isLineEnd ? "LINEEND" : "LINEIN",
        entry.alignmentStatus,
        fontStatus,
        fontSize,
        entry.token.bold ? "1" : "0",
        entry.token.italic ? "1" : "0",
        caps,
        digit,
        text.length === 1 ? "1" : "0",
        punctType(text),
        String(entry.relativeDocumentPosition),
        String(entry.relativePagePosition),
        entry.bitmapAround ? "1" : "0",
        entry.calloutType,
        entry.calloutKnown ? "1" : "0",
        entry.superscript ? "1" : "0",
      ],
      origin: {
        pageIndex: entry.pageIndex,
        blockIndex: entry.blockIndex,
        lineIndex: entry.lineIndexInPage,
        columnIndex: entry.line.columnIndex,
        bbox: {
          x: entry.token.x,
          y: entry.token.y,
          width: entry.token.width,
          height: entry.token.height,
        },
      },
    };
  });
}

function buildFallbackRows(text: string): Array<{ token: string; columns: string[]; origin: SequenceItemOrigin }> {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const entries: Array<{ token: string; lineIndex: number; tokenIndex: number; tokensInLine: number }> = [];
  for (const [lineIndex, line] of lines.entries()) {
    const tokens = line.match(TOKEN_RE) ?? [];
    for (const [tokenIndex, token] of tokens.entries()) {
      entries.push({ token, lineIndex, tokenIndex, tokensInLine: tokens.length });
    }
  }
  const totalChars = entries.reduce((sum, item) => sum + item.token.length, 0) || 1;
  let seenChars = 0;
  return entries.map((item, index) => {
    const digit = ALL_DIGIT_RE.test(item.token) ? "ALLDIGIT" : ANY_DIGIT_RE.test(item.token) ? "CONTAINSDIGITS" : "NODIGIT";
    const caps = digit === "ALLDIGIT" ? "NOCAPS" : capitalization(item.token);
    const row = {
      token: item.token,
      columns: [
        item.token,
        item.token.toLowerCase(),
        prefix(item.token, 1),
        prefix(item.token, 2),
        prefix(item.token, 3),
        prefix(item.token, 4),
        suffix(item.token, 1),
        suffix(item.token, 2),
        suffix(item.token, 3),
        suffix(item.token, 4),
        index === 0 ? "BLOCKSTART" : index === entries.length - 1 ? "BLOCKEND" : "BLOCKIN",
        item.tokenIndex === 0 ? "LINESTART" : item.tokenIndex === item.tokensInLine - 1 ? "LINEEND" : "LINEIN",
        "ALIGNEDLEFT",
        "SAMEFONT",
        "SAMEFONTSIZE",
        "0",
        "0",
        caps,
        digit,
        item.token.length === 1 ? "1" : "0",
        punctType(item.token),
        String(linearScaling(seenChars, totalChars, POSITION_BINS)),
        String(linearScaling(item.lineIndex, lines.length || 1, POSITION_BINS)),
        "0",
        inferCalloutType(item.token),
        inferCalloutType(item.token) !== "UNKNOWN" ? "1" : "0",
        "0",
      ],
      origin: { lineIndex: item.lineIndex },
    };
    seenChars += item.token.length;
    return row;
  });
}

function prefix(value: string, size: number): string {
  return value.slice(0, size);
}

function suffix(value: string, size: number): string {
  return value.slice(-size);
}

function capitalization(value: string): string {
  if (!value) return "NOCAPS";
  if (value.toUpperCase() === value && /[A-Z]/.test(value)) return "ALLCAP";
  if (/^[A-Z]/.test(value)) return "INITCAP";
  return "NOCAPS";
}

function punctType(text: string): string {
  if (text === "(" || text === "[") return "OPENBRACKET";
  if (text === ")" || text === "]") return "ENDBRACKET";
  if (text === ".") return "DOT";
  if (text === ",") return "COMMA";
  if (text === "-") return "HYPHEN";
  if (text === '"' || text === "'" || text === "`") return "QUOTE";
  if (PUNCT_RE.test(text)) return "PUNCT";
  return "NOPUNCT";
}

function inferCalloutType(text: string): string {
  if (CALL_OUT_NUMBER_RE.test(text)) return "NUMBER";
  if (CALL_OUT_AUTHOR_RE.test(text)) return "AUTHOR";
  return "UNKNOWN";
}

function linearScaling(value: number, total: number, bins: number): number {
  if (!Number.isFinite(total) || total <= 0) return 0;
  const ratio = Math.max(0, Math.min(1, value / total));
  return Math.min(bins, Math.max(0, Math.floor(ratio * bins)));
}

function expandUnaryTemplates(rows: string[][], index: number, templates: CompiledOnnxMetadata["templates"]): string[] {
  const output: string[] = [];
  for (const template of templates) {
    const expanded = template.raw.replace(/%x\[(-?\d+),(-?\d+)\]/g, (_, rowOffsetRaw: string, columnRaw: string) => {
      const rowOffset = Number.parseInt(rowOffsetRaw, 10);
      const column = Number.parseInt(columnRaw, 10);
      const row = rows[index + rowOffset];
      if (!row) {
        return rowOffset < 0 ? "_B-1" : "_B+1";
      }
      return row[column] ?? "";
    });
    output.push(expanded);
  }
  return output;
}
