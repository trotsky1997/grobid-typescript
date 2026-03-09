import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { buildLayoutDocument } from "./layout_document.js";
import { PdfLayoutDocument } from "./pdf_layout.js";
import { CompiledOnnxMetadata, SequenceItemOrigin } from "./types.js";

const DEFAULT_LEXICON_ROOT = "/home/aka/pdf-parse/grobid/grobid-home/lexicon";
const POSITION_BINS = 12;
const LINE_SCALE = 10;
const MONTHS = new Set([
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "sept",
  "oct",
  "nov",
  "dec",
]);
const SECTION_HEADING_RE = /^(abstract|references|bibliography|acknowledg(e)?ments?|appendix|supplementary|contents?|introduction|keywords?)$/i;
const EMAIL_RE = /[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/;
const HTTP_RE = /(?:https?:\/\/|www\.)\S+/i;
const YEAR_RE = /(?:19|20)\d{2}/;
const ALL_DIGIT_RE = /^\d+$/;
const PUNCT_RE = /^[,:;?.]+$/;
const TOKEN_RE = /https?:\/\/\S+|www\.\S+|[\w]+(?:[.'’`-][\w]+)*|[^\s]/g;

export interface SegmentationFeatureGeneratorOptions {
  lexiconRoot?: string;
}

export interface SegmentationFeatureRow {
  line: string;
  columns: string[];
  origin?: SequenceItemOrigin;
}

interface LineToken {
  text: string;
}

interface LineEntry {
  raw: string;
  trimmed: string;
  tokens: LineToken[];
  pageIndex: number;
  blockIndex: number;
  columnIndex?: number;
  pageLineIndex: number;
  globalLineIndex: number;
  charOffsetInDocument: number;
  charOffsetInPage: number;
  maxLineLengthInBlock: number;
  xMin?: number;
  yMin?: number;
  xMax?: number;
  yMax?: number;
  lineHeight?: number;
  pageWidth?: number;
  pageHeight?: number;
  bitmapAround?: boolean;
  vectorAround?: boolean;
  inMainArea?: boolean;
}

export class SegmentationLexicon {
  readonly commonWords: Set<string>;
  readonly firstNames: Set<string>;
  readonly lastNames: Set<string>;

  private constructor(commonWords: Set<string>, firstNames: Set<string>, lastNames: Set<string>) {
    this.commonWords = commonWords;
    this.firstNames = firstNames;
    this.lastNames = lastNames;
  }

  static async load(options: SegmentationFeatureGeneratorOptions = {}): Promise<SegmentationLexicon> {
    const lexiconRoot = options.lexiconRoot ?? DEFAULT_LEXICON_ROOT;
    const [commonWords, firstNames, lastNames] = await Promise.all([
      loadWordformSet(`${lexiconRoot}/wordforms/english.wf`, 0),
      loadWordformSet(`${lexiconRoot}/names/firstname.5k`, 0),
      loadWordformSet(`${lexiconRoot}/names/lastname.5k`, 0),
    ]);
    return new SegmentationLexicon(commonWords, firstNames, lastNames);
  }

  isCommon(token: string): boolean {
    return this.commonWords.has(token.toLowerCase());
  }

  isProperName(token: string): boolean {
    const lower = token.toLowerCase();
    return this.firstNames.has(lower) || this.lastNames.has(lower);
  }
}

export class SegmentationFeatureGenerator {
  readonly lexicon: SegmentationLexicon;

  constructor(lexicon: SegmentationLexicon) {
    this.lexicon = lexicon;
  }

  async buildConcreteFeatures(
    text: string,
    metadata: CompiledOnnxMetadata,
  ): Promise<{ lines: string[]; rawFeaturesByLine: string[][]; featureColumnsByLine: string[][]; origins?: SequenceItemOrigin[] }> {
    const rows = this.buildFeatureRows(text);
    const rawFeaturesByLine = rows.map((item, index, allRows) =>
      expandUnaryTemplates(allRows.map((row) => row.columns), index, metadata.templates),
    );
    return {
      lines: rows.map((row) => row.line),
      rawFeaturesByLine,
      featureColumnsByLine: rows.map((row) => row.columns),
      origins: rows.map((row) => row.origin ?? {}),
    };
  }

  async buildConcreteFeaturesFromLayout(
    layout: PdfLayoutDocument,
    metadata: CompiledOnnxMetadata,
  ): Promise<{ lines: string[]; rawFeaturesByLine: string[][]; featureColumnsByLine: string[][]; origins?: SequenceItemOrigin[] }> {
    const rows = this.buildFeatureRowsFromLayout(layout);
    const rawFeaturesByLine = rows.map((item, index, allRows) =>
      expandUnaryTemplates(allRows.map((row) => row.columns), index, metadata.templates),
    );
    return {
      lines: rows.map((row) => row.line),
      rawFeaturesByLine,
      featureColumnsByLine: rows.map((row) => row.columns),
      origins: rows.map((row) => row.origin ?? {}),
    };
  }

  buildFeatureRows(text: string): SegmentationFeatureRow[] {
    const lines = collectLines(text);
    return this.buildFeatureRowsFromLines(lines);
  }

  buildFeatureRowsFromLayout(layout: PdfLayoutDocument): SegmentationFeatureRow[] {
    const lines = collectLinesFromLayout(layout);
    return this.buildFeatureRowsFromLines(lines);
  }

  private buildFeatureRowsFromLines(lines: LineEntry[]): SegmentationFeatureRow[] {
    if (lines.length === 0) {
      return [];
    }

    const pageCount = Math.max(...lines.map((line) => line.pageIndex), 0) + 1;
    const pageLineCounts = new Map<number, number>();
    for (const line of lines) {
      pageLineCounts.set(line.pageIndex, (pageLineCounts.get(line.pageIndex) ?? 0) + 1);
    }

    const repeatedPatterns = collectRepeatedPatterns(lines);
    const firstOccurrenceSeen = new Set<string>();
    const lineRanks = assignPseudoFontRanks(lines);

    let previousRank = 0;
    let previousPageIndex = -1;
    const rows: SegmentationFeatureRow[] = [];
    const totalDocumentChars =
      lines.reduce((sum, line) => sum + line.raw.length + 1, 0) + 1;

    for (const line of lines) {
      const rank = lineRanks.get(line.globalLineIndex) ?? 1;
      const fontStatus =
        previousPageIndex !== line.pageIndex || rank !== previousRank ? "NEWFONT" : "SAMEFONT";
      const fontSize =
        previousPageIndex !== line.pageIndex || rank > previousRank
          ? "HIGHERFONT"
          : rank < previousRank
            ? "LOWERFONT"
            : "SAMEFONTSIZE";
      previousRank = rank;
      previousPageIndex = line.pageIndex;

      const firstToken = line.tokens[0]?.text ?? "";
      const secondToken = line.tokens[1]?.text ?? firstToken;
      const pattern = normalizedLinePattern(line.trimmed);
      const repetitivePattern = repeatedPatterns.has(pattern);
      const firstRepetitivePattern = repetitivePattern && !firstOccurrenceSeen.has(pattern);
      if (firstRepetitivePattern) {
        firstOccurrenceSeen.add(pattern);
      }

      const columns = [
        firstToken,
        secondToken,
        firstToken.toLowerCase(),
        prefix(firstToken, 1),
        prefix(firstToken, 2),
        prefix(firstToken, 3),
        prefix(firstToken, 4),
        blockStatus(line, lines),
        pageStatus(line.pageLineIndex, pageLineCounts.get(line.pageIndex) ?? 1),
        fontStatus,
        fontSize,
        rank >= 2 ? "1" : "0",
        isItalicLine(line.trimmed) ? "1" : "0",
        capitalization(firstToken),
        digitClass(firstToken),
        firstToken.length === 1 ? "1" : "0",
        this.lexicon.isProperName(firstToken) ? "1" : "0",
        this.lexicon.isCommon(firstToken) ? "1" : "0",
        "0",
        YEAR_RE.test(firstToken) ? "1" : "0",
        MONTHS.has(firstToken.toLowerCase()) ? "1" : "0",
        EMAIL_RE.test(line.trimmed) ? "1" : "0",
        HTTP_RE.test(line.trimmed) ? "1" : "0",
        punctType(firstToken),
        String(
          line.yMin !== undefined && line.pageHeight !== undefined
            ? scaledByExtent(line.pageIndex, line.yMin, line.pageHeight, pageCount, POSITION_BINS)
            : linearScaling(line.charOffsetInDocument, totalDocumentChars, POSITION_BINS),
        ),
        punctuationProfile(line.trimmed),
        String(Math.min(punctuationProfile(line.trimmed).length, POSITION_BINS)),
        String(linearScaling(line.trimmed.length, line.maxLineLengthInBlock, LINE_SCALE)),
        line.bitmapAround ? "1" : "0",
        line.vectorAround ? "1" : "0",
        repetitivePattern ? "1" : "0",
        firstRepetitivePattern ? "1" : "0",
        line.inMainArea === false ? "0" : "1",
      ];

      rows.push({
        line: line.trimmed,
        columns,
        origin: {
          pageIndex: line.pageIndex,
          blockIndex: line.blockIndex,
          lineIndex: line.pageLineIndex,
          columnIndex: line.columnIndex,
          bbox:
            line.xMin !== undefined &&
            line.yMin !== undefined &&
            line.xMax !== undefined &&
            line.yMax !== undefined
              ? {
                  x: line.xMin,
                  y: line.yMin,
                  width: Math.max(line.xMax - line.xMin, 0),
                  height: Math.max(line.yMax - line.yMin, 0),
                }
              : undefined,
        },
      });
    }

  return rows;
  }
}

function collectLines(text: string): LineEntry[] {
  const pageTexts = text.split(/\f/);
  const lines: LineEntry[] = [];
  let globalLineIndex = 0;
  let charOffsetInDocument = 0;

  for (const [pageIndex, pageText] of pageTexts.entries()) {
    const rawBlocks = pageText
      .split(/\r?\n\s*\r?\n/)
      .map((block) => block.split(/\r?\n/))
      .filter((block) => block.some((line) => line.trim().length > 0));

    let pageLineIndex = 0;
    let charOffsetInPage = 0;

    for (const [blockIndex, blockLines] of rawBlocks.entries()) {
      const nonEmpty = blockLines.filter((line) => line.trim().length > 0);
      const maxLineLengthInBlock = Math.max(...nonEmpty.map((line) => line.trim().length), 1);

      for (const rawLine of blockLines) {
        const trimmed = rawLine.trim();
        if (!trimmed) {
          charOffsetInDocument += rawLine.length + 1;
          charOffsetInPage += rawLine.length + 1;
          continue;
        }

        const tokens = tokenizeLine(trimmed);
        if (tokens.length === 0) {
          charOffsetInDocument += rawLine.length + 1;
          charOffsetInPage += rawLine.length + 1;
          continue;
        }

        lines.push({
          raw: rawLine,
          trimmed,
          tokens,
          pageIndex,
          blockIndex,
          pageLineIndex,
          globalLineIndex,
          charOffsetInDocument,
          charOffsetInPage,
          maxLineLengthInBlock,
        });

        globalLineIndex += 1;
        pageLineIndex += 1;
        charOffsetInDocument += rawLine.length + 1;
        charOffsetInPage += rawLine.length + 1;
      }
    }

    charOffsetInDocument += 1;
  }

  return lines;
}

function collectLinesFromLayout(layout: PdfLayoutDocument): LineEntry[] {
  const normalized = buildLayoutDocument(layout);
  const lines: LineEntry[] = [];
  let charOffsetInDocument = 0;

  for (const page of normalized.pages) {
    let charOffsetInPage = 0;
    const blockMaxLengths = new Map<number, number>();
    for (const block of page.blocks) {
      const maxLineLength = Math.max(...block.lines.map((line) => line.text.trim().length), 1);
      blockMaxLengths.set(block.blockIndex, maxLineLength);
    }

    for (const line of page.readingOrderLines) {
      const trimmed = line.text.trim();
      if (!trimmed || line.raw.isVertical) {
        continue;
      }

      lines.push({
        raw: line.text,
        trimmed,
        tokens: line.tokens.map((word) => ({ text: word.text })),
        pageIndex: line.pageIndex,
        blockIndex: line.blockIndex,
        columnIndex: line.columnIndex,
        pageLineIndex: line.lineIndexInPage,
        globalLineIndex: lines.length,
        charOffsetInDocument,
        charOffsetInPage,
        maxLineLengthInBlock: blockMaxLengths.get(line.blockIndex) ?? trimmed.length,
        xMin: line.bbox.x,
        yMin: line.bbox.y,
        xMax: line.bbox.x + line.bbox.width,
        yMax: line.bbox.y + line.bbox.height,
        lineHeight: line.averageTokenHeight,
        pageWidth: page.width,
        pageHeight: page.height,
        bitmapAround: false,
        vectorAround: false,
        inMainArea: line.inMainArea,
      });

      charOffsetInDocument += trimmed.length + 1;
      charOffsetInPage += trimmed.length + 1;
    }

    charOffsetInDocument += 1;
  }

  return lines;
}

function tokenizeLine(line: string): LineToken[] {
  return Array.from(line.matchAll(TOKEN_RE), (match) => ({ text: match[0] }));
}

function expandUnaryTemplates(rows: string[][], rowIndex: number, templates: CompiledOnnxMetadata["templates"]): string[] {
  return templates.map((template) => {
    const body = template.raw.split(":", 2)[1] ?? "";
    const parts = body.split("/");
    const values = parts.map((part) => {
      const match = /%x\[(-?\d+),(\d+)\]/.exec(part);
      if (!match) {
        throw new Error(`Unsupported template segment: ${part}`);
      }
      const offset = Number(match[1]);
      const col = Number(match[2]);
      const target = rowIndex + offset;
      if (target < 0) {
        return `_x${target}`;
      }
      if (target >= rows.length) {
        return `_x+${target - rows.length + 1}`;
      }
      return rows[target][col] ?? "_x";
    });
    return `${template.key}:${values.join("/")}`;
  });
}

function assignPseudoFontRanks(lines: LineEntry[]): Map<number, number> {
  const ranks = new Map<number, number>();
  const firstPageTopLimit = Math.min(
    6,
    lines.filter((line) => line.pageIndex === 0).length,
  );
  const measuredHeights = lines.map((line) => line.lineHeight ?? 0).filter((value) => value > 0);
  const averageHeight =
    measuredHeights.reduce((sum, value) => sum + value, 0) / Math.max(measuredHeights.length, 1);

  for (const line of lines) {
    const firstWord = line.tokens[0]?.text ?? "";
    const isSectionHeading =
      line.tokens.length <= 6 &&
      SECTION_HEADING_RE.test(line.trimmed.replace(/[:.]+$/, ""));
    const isTopHeader = line.pageIndex === 0 && line.pageLineIndex < firstPageTopLimit;
    const isFooterLike =
      line.pageLineIndex <= 1 ||
      /^(arXiv:|page \d+|\d+)$/.test(line.trimmed) ||
      repeatedFooterHeadPattern(line.trimmed);
    const isReferenceHeading = /^(references|bibliography)$/i.test(line.trimmed);

    if (isTopHeader && line.trimmed.length > 20 && !EMAIL_RE.test(line.trimmed)) {
      ranks.set(line.globalLineIndex, 3);
      continue;
    }
    if (isSectionHeading || isReferenceHeading) {
      ranks.set(line.globalLineIndex, 2);
      continue;
    }
    if (isFooterLike) {
      ranks.set(line.globalLineIndex, 0);
      continue;
    }
    if ((line.lineHeight ?? 0) > averageHeight * 1.15) {
      ranks.set(line.globalLineIndex, 2);
      continue;
    }
    if (firstWord && testAllCapital(firstWord) && line.tokens.length <= 5) {
      ranks.set(line.globalLineIndex, 2);
      continue;
    }
    ranks.set(line.globalLineIndex, 1);
  }

  return ranks;
}

function repeatedFooterHeadPattern(line: string): boolean {
  return /^(received|accepted|published|copyright|doi|issn)\b/i.test(line);
}

function collectRepeatedPatterns(lines: LineEntry[]): Set<string> {
  const counts = new Map<string, number>();
  const grouped = new Map<number, LineEntry[]>();
  for (const line of lines) {
    if (!grouped.has(line.pageIndex)) {
      grouped.set(line.pageIndex, []);
    }
    grouped.get(line.pageIndex)?.push(line);
  }

  for (const pageLines of grouped.values()) {
    const edgeLines = pageLines.slice(0, 2).concat(pageLines.slice(-2));
    for (const line of edgeLines) {
      const pattern = normalizedLinePattern(line.trimmed);
      if (pattern.length <= 8) {
        continue;
      }
      counts.set(pattern, (counts.get(pattern) ?? 0) + 1);
    }
  }

  const repeated = new Set<string>();
  for (const [pattern, count] of counts) {
    if (count > 1) {
      repeated.add(pattern);
    }
  }
  return repeated;
}

function normalizedLinePattern(line: string): string {
  return line
    .replace(/\d/g, "0")
    .replace(/[A-Z]/g, "A")
    .replace(/[a-z]/g, "a")
    .replace(/\s+/g, " ")
    .trim();
}

function blockStatus(line: LineEntry, allLines: LineEntry[]): string {
  const previous = allLines[line.globalLineIndex - 1];
  const next = allLines[line.globalLineIndex + 1];
  if (!previous || previous.pageIndex !== line.pageIndex || previous.blockIndex !== line.blockIndex) {
    return "BLOCKSTART";
  }
  if (!next || next.pageIndex !== line.pageIndex || next.blockIndex !== line.blockIndex) {
    return "BLOCKEND";
  }
  return "BLOCKIN";
}

function pageStatus(pageLineIndex: number, pageLineCount: number): string {
  if (pageLineIndex === 0) {
    return "PAGESTART";
  }
  if (pageLineIndex >= pageLineCount - 1) {
    return "PAGEEND";
  }
  return "PAGEIN";
}

function capitalization(token: string): string {
  if (ALL_DIGIT_RE.test(token)) {
    return "NOCAPS";
  }
  if (testAllCapital(token)) {
    return "ALLCAP";
  }
  const firstChar = token[0];
  if (firstChar && firstChar === firstChar.toUpperCase() && firstChar !== firstChar.toLowerCase()) {
    return "INITCAP";
  }
  return "NOCAPS";
}

function digitClass(token: string): string {
  if (ALL_DIGIT_RE.test(token)) {
    return "ALLDIGIT";
  }
  for (const char of token) {
    if (char >= "0" && char <= "9") {
      return "CONTAINSDIGITS";
    }
  }
  return "NODIGIT";
}

function punctType(token: string): string {
  if (PUNCT_RE.test(token)) {
    return "PUNCT";
  }
  if (token === "(" || token === "[") {
    return "OPENBRACKET";
  }
  if (token === ")" || token === "]") {
    return "ENDBRACKET";
  }
  if (token === ".") {
    return "DOT";
  }
  if (token === ",") {
    return "COMMA";
  }
  if (token === "-") {
    return "HYPHEN";
  }
  if (token === "\"" || token === "'" || token === "`") {
    return "QUOTE";
  }
  return "NOPUNCT";
}

function punctuationProfile(line: string): string {
  const punct = ",.:;?!.()[]{}'\"`-_/\\";
  let out = "";
  for (const char of line) {
    if (char === " ") {
      continue;
    }
    if (punct.includes(char)) {
      out += char;
    }
  }
  return out.length === 0 ? "no" : out;
}

function prefix(value: string, count: number): string {
  return value.length < count ? value : value.slice(0, count);
}

function linearScaling(position: number, total: number, bins: number): number {
  if (position <= 0) {
    return 0;
  }
  if (position >= total) {
    return bins;
  }
  return Math.trunc((position / total) * bins);
}

function scaledByExtent(pageIndex: number, positionInPage: number, pageExtent: number, pageCount: number, bins: number): number {
  const totalExtent = Math.max(pageExtent * Math.max(pageCount, 1), 1);
  const absolutePosition = pageIndex * pageExtent + positionInPage;
  return linearScaling(absolutePosition, totalExtent, bins);
}
function testAllCapital(token: string): boolean {
  if (token.length === 0) {
    return false;
  }
  for (const char of token) {
    if (char.toLowerCase() !== char.toUpperCase() && char === char.toLowerCase()) {
      return false;
    }
  }
  return true;
}

function isItalicLine(line: string): boolean {
  return /\b(et al\.|via|vs\.|ibid)\b/i.test(line);
}

async function loadWordformSet(path: string, column: number): Promise<Set<string>> {
  const result = new Set<string>();
  const rl = createInterface({
    input: createReadStream(path, { encoding: "utf8" }),
    crlfDelay: Infinity,
  });

  for await (const line of rl) {
    if (!line) {
      continue;
    }
    const parts = line.split("\t");
    const raw = (parts[column] ?? "").trim().toLowerCase();
    if (raw) {
      result.add(raw);
    }
  }
  return result;
}
