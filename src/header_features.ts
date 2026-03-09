import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { buildLayoutDocument, layoutWordsToSpans } from "./layout_document.js";
import { PdfLayoutDocument } from "./pdf_layout.js";
import { CompiledOnnxMetadata, HeaderFieldMap, SequenceItemOrigin } from "./types.js";

const DEFAULT_LEXICON_ROOT = "/home/aka/pdf-parse/grobid/grobid-home/lexicon";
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
const TITLE_STOPWORDS = new Set(["abstract", "keywords", "introduction", "references"]);
const AFFILIATION_KEYWORDS = /\b(university|institute|department|school|laboratory|lab|college|centre|center|hospital|research|academy|faculty)\b/i;
const EMAIL_RE = /[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/;
const HTTP_RE = /(?:https?:\/\/|www\.)\S+/i;
const YEAR_RE = /(?:19|20)\d{2}/;
const ALL_DIGIT_RE = /^\d+$/;
const PUNCT_RE = /^[,:;?.]+$/;
const TOKEN_RE = /https?:\/\/\S+|www\.\S+|[\w]+(?:[.'’`-][\w]+)*|[^\s]/g;

export interface HeaderFeatureGeneratorOptions {
  lexiconRoot?: string;
}

export interface HeaderFeatureToken {
  token: string;
  columns: string[];
  origin?: SequenceItemOrigin;
}

interface TokenSpan {
  text: string;
  start: number;
  origin?: SequenceItemOrigin;
}

interface LineEntry {
  raw: string;
  trimmed: string;
  leadingSpaces: number;
  tokens: TokenSpan[];
  blockIndex: number;
  lineIndex: number;
  pageIndex?: number;
  pageLineIndex?: number;
  columnIndex?: number;
  xMin?: number;
  yMin?: number;
  xMax?: number;
  yMax?: number;
  lineHeight?: number;
  pageWidth?: number;
  centered?: boolean;
  vertical?: boolean;
}

export class HeaderLexicon {
  readonly commonWords: Set<string>;
  readonly firstNames: Set<string>;
  readonly lastNames: Set<string>;
  readonly locations: Set<string>;

  private constructor(
    commonWords: Set<string>,
    firstNames: Set<string>,
    lastNames: Set<string>,
    locations: Set<string>,
  ) {
    this.commonWords = commonWords;
    this.firstNames = firstNames;
    this.lastNames = lastNames;
    this.locations = locations;
  }

  static async load(options: HeaderFeatureGeneratorOptions = {}): Promise<HeaderLexicon> {
    const lexiconRoot = options.lexiconRoot ?? DEFAULT_LEXICON_ROOT;
    const [commonWords, firstNames, lastNames, locations, countries] = await Promise.all([
      loadWordformSet(`${lexiconRoot}/wordforms/english.wf`, 0),
      loadWordformSet(`${lexiconRoot}/names/firstname.5k`, 0),
      loadWordformSet(`${lexiconRoot}/names/lastname.5k`, 0),
      loadPlainSet(`${lexiconRoot}/places/location.txt`),
      loadPlainSet(`${lexiconRoot}/countries/location.country`),
    ]);
    for (const value of countries) {
      locations.add(value);
    }
    return new HeaderLexicon(commonWords, firstNames, lastNames, locations);
  }

  isCommon(token: string): boolean {
    return this.commonWords.has(token.toLowerCase());
  }

  isProperName(token: string): boolean {
    const lower = token.toLowerCase();
    return this.firstNames.has(lower) || this.lastNames.has(lower);
  }

  isLocation(token: string): boolean {
    return this.locations.has(token.toLowerCase());
  }
}

export class HeaderFeatureGenerator {
  readonly lexicon: HeaderLexicon;

  constructor(lexicon: HeaderLexicon) {
    this.lexicon = lexicon;
  }

  async buildConcreteFeatures(
    text: string,
    metadata: CompiledOnnxMetadata,
  ): Promise<{ tokens: string[]; rawFeaturesByToken: string[][]; featureColumnsByToken: string[][]; origins?: SequenceItemOrigin[] }> {
    const featureRows = this.buildFeatureRows(text);
    const rawFeaturesByToken = featureRows.map((item, index, rows) =>
      expandUnaryTemplates(rows.map((row) => row.columns), index, metadata.templates),
    );
    return {
      tokens: featureRows.map((item) => item.token),
      rawFeaturesByToken,
      featureColumnsByToken: featureRows.map((item) => item.columns),
      origins: featureRows.map((item) => item.origin ?? {}),
    };
  }

  async buildConcreteFeaturesFromLayout(
    layout: PdfLayoutDocument,
    metadata: CompiledOnnxMetadata,
  ): Promise<{ tokens: string[]; rawFeaturesByToken: string[][]; featureColumnsByToken: string[][]; origins?: SequenceItemOrigin[] }> {
    const featureRows = this.buildFeatureRowsFromLayout(layout);
    const rawFeaturesByToken = featureRows.map((item, index, rows) =>
      expandUnaryTemplates(rows.map((row) => row.columns), index, metadata.templates),
    );
    return {
      tokens: featureRows.map((item) => item.token),
      rawFeaturesByToken,
      featureColumnsByToken: featureRows.map((item) => item.columns),
      origins: featureRows.map((item) => item.origin ?? {}),
    };
  }

  buildFeatureRows(text: string): HeaderFeatureToken[] {
    const lines = collectLines(text);
    return this.buildFeatureRowsFromLines(lines);
  }

  buildFeatureRowsFromLayout(layout: PdfLayoutDocument): HeaderFeatureToken[] {
    const lines = collectHeaderLinesFromLayout(layout);
    return this.buildFeatureRowsFromLines(lines);
  }

  private buildFeatureRowsFromLines(lines: LineEntry[]): HeaderFeatureToken[] {
    if (lines.length === 0) {
      return [];
    }

    const titleLineIndexes = detectTitleLines(lines);
    const lineRanks = assignPseudoFontRanks(lines, titleLineIndexes);
    const maxRank = Math.max(...lineRanks.values(), 1);

    const rows: HeaderFeatureToken[] = [];
    let previousAlignmentIndent = lines[0].leadingSpaces;
    let previousRank = 0;

    for (const [lineIndex, line] of lines.entries()) {
      const alignmentStatus =
        lineIndex > 0 && line.leadingSpaces - previousAlignmentIndent > 1 ? "LINEINDENT" : "ALIGNEDLEFT";
      previousAlignmentIndent = line.leadingSpaces;

      const rank = lineRanks.get(lineIndex) ?? 1;
      const lineFontStatus = lineIndex === 0 || rank !== previousRank ? "NEWFONT" : "SAMEFONT";
      const lineFontSize =
        lineIndex === 0 || rank > previousRank ? "HIGHERFONT" : rank < previousRank ? "LOWERFONT" : "SAMEFONTSIZE";
      previousRank = rank;

      for (const [tokenIndex, token] of line.tokens.entries()) {
        const locationFlag =
          this.lexicon.isLocation(token.text) &&
          !this.lexicon.isCommon(token.text) &&
          capitalization(token.text) !== "NOCAPS"
            ? "1"
            : "0";
        const columns = [
          token.text,
          token.text.toLowerCase(),
          prefix(token.text, 1),
          prefix(token.text, 2),
          prefix(token.text, 3),
          prefix(token.text, 4),
          suffix(token.text, 1),
          suffix(token.text, 2),
          suffix(token.text, 3),
          suffix(token.text, 4),
          tokenBlockStatus(line.blockIndex, lineIndex, tokenIndex, line.tokens.length, lines),
          tokenIndex === 0 ? "LINESTART" : tokenIndex === line.tokens.length - 1 ? "LINEEND" : "LINEIN",
          alignmentStatus,
          tokenIndex === 0 ? lineFontStatus : "SAMEFONT",
          tokenIndex === 0 ? lineFontSize : "SAMEFONTSIZE",
          titleLineIndexes.has(lineIndex) ? "1" : "0",
          "0",
          capitalization(token.text),
          digitClass(token.text),
          token.text.length === 1 ? "1" : "0",
          this.lexicon.isProperName(token.text) ? "1" : "0",
          this.lexicon.isCommon(token.text) ? "1" : "0",
          YEAR_RE.test(token.text) ? "1" : "0",
          MONTHS.has(token.text.toLowerCase()) ? "1" : "0",
          locationFlag,
          EMAIL_RE.test(token.text) ? "1" : "0",
          HTTP_RE.test(token.text) ? "1" : "0",
          punctType(token.text),
          rank === maxRank ? "1" : "0",
        ];
        rows.push({
          token: token.text,
          columns,
          origin:
            token.origin ??
            (line.pageIndex !== undefined || line.pageLineIndex !== undefined
              ? {
                  pageIndex: line.pageIndex,
                  blockIndex: line.blockIndex,
                  lineIndex: line.pageLineIndex ?? line.lineIndex,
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
                }
              : undefined),
        });
      }
    }

    return rows;
  }

  inferHeuristicFields(text: string): HeaderFieldMap {
    const lines = collectLines(text);
    return this.inferHeuristicFieldsFromLines(lines);
  }

  inferHeuristicFieldsFromLayout(layout: PdfLayoutDocument): HeaderFieldMap {
    const lines = collectHeaderLinesFromLayout(layout);
    return this.inferHeuristicFieldsFromLines(lines);
  }

  private inferHeuristicFieldsFromLines(lines: LineEntry[]): HeaderFieldMap {
    if (lines.length === 0) {
      return {};
    }

    const titleLineIndexes = detectTitleLines(lines);
    const firstTitle = Math.min(...titleLineIndexes);
    const lastTitle = Math.max(...titleLineIndexes);
    const stopIndex = lines.findIndex((line) => TITLE_STOPWORDS.has(firstWord(line.trimmed)));
    const headerEnd = stopIndex >= 0 ? stopIndex : Math.min(lines.length, lastTitle + 6);
    const fields: HeaderFieldMap = {};

    const title = lines
      .filter((_, index) => titleLineIndexes.has(index))
      .map((line) => line.trimmed)
      .join(" ")
      .trim();
    if (title) {
      fields.title = [title];
    }

    for (let index = lastTitle + 1; index < headerEnd; index += 1) {
      const line = lines[index];
      const value = line.trimmed;
      if (!value) {
        continue;
      }

      if (EMAIL_RE.test(value)) {
        appendField(fields, "email", value);
        continue;
      }

      if (HTTP_RE.test(value)) {
        appendField(fields, "web", value);
        continue;
      }

      if (AFFILIATION_KEYWORDS.test(value) || containsLikelyLocation(line.tokens, this.lexicon)) {
        appendField(fields, "affiliation", value);
        continue;
      }

      if (index <= firstTitle + 3 && looksLikeAuthorLine(line, this.lexicon)) {
        appendField(fields, "author", value);
      }
    }

    return fields;
  }
}

function collectLines(text: string): LineEntry[] {
  const rawBlocks = text
    .split(/\r?\n\s*\r?\n/)
    .map((block) => block.split(/\r?\n/))
    .filter((block) => block.some((line) => line.trim().length > 0));

  const lines: LineEntry[] = [];
  let globalLineIndex = 0;
  for (const [blockIndex, blockLines] of rawBlocks.entries()) {
    for (const rawLine of blockLines) {
      const trimmed = rawLine.trim();
      const tokens = tokenizeLine(rawLine);
      if (trimmed.length === 0 || tokens.length === 0) {
        continue;
      }
      lines.push({
        raw: rawLine,
        trimmed,
        leadingSpaces: leadingWhitespace(rawLine),
        tokens,
        blockIndex,
        lineIndex: globalLineIndex,
      });
      globalLineIndex += 1;
    }
  }
  return lines;
}

function collectHeaderLinesFromLayout(layout: PdfLayoutDocument): LineEntry[] {
  const normalized = buildLayoutDocument(layout);
  const firstPage = normalized.pages[0];
  if (!firstPage) {
    return [];
  }

  const maxHeaderY = Math.max(260, firstPage.height * 0.42);
  const candidateLines = firstPage.lines
    .slice()
    .sort((a, b) => a.bbox.y - b.bbox.y || a.bbox.x - b.bbox.x)
    .filter(
    (line) =>
      !line.raw.isVertical &&
      line.bbox.y <= maxHeaderY &&
      line.tokens.length > 0 &&
      !/^arxiv:/i.test(line.text.trim()),
  );

  return candidateLines.map((line, index) => {
    const tokenSpans = layoutWordsToSpans(line.raw.words);
    return {
      raw: line.text,
      trimmed: line.text.trim(),
      leadingSpaces: Math.max(0, Math.round(line.indentRatio * 40)),
      tokens: tokenSpans.map((token, tokenIndex) => ({
        ...token,
        origin: {
          pageIndex: line.pageIndex,
          blockIndex: line.blockIndex,
          lineIndex: line.lineIndexInPage,
          columnIndex: line.columnIndex,
          bbox: (() => {
            const word = line.raw.words[tokenIndex];
            if (!word) {
              return {
                x: line.bbox.x,
                y: line.bbox.y,
                width: line.bbox.width,
                height: line.bbox.height,
              };
            }
            return {
              x: word.xMin,
              y: word.yMin,
              width: Math.max(word.xMax - word.xMin, 0),
              height: Math.max(word.yMax - word.yMin, 0),
            };
          })(),
        },
      })),
      blockIndex: line.blockIndex,
      lineIndex: index,
      pageIndex: line.pageIndex,
      pageLineIndex: line.lineIndexInPage,
      columnIndex: line.columnIndex,
      xMin: line.bbox.x,
      yMin: line.bbox.y,
      xMax: line.bbox.x + line.bbox.width,
      yMax: line.bbox.y + line.bbox.height,
      lineHeight: line.averageTokenHeight,
      pageWidth: firstPage.width,
      centered: line.centered,
      vertical: line.raw.isVertical,
    };
  });
}

function detectTitleLines(lines: LineEntry[]): Set<number> {
  const stopIndex = lines.findIndex((line) => TITLE_STOPWORDS.has(firstWord(line.trimmed)));
  const windowEnd = stopIndex >= 0 ? stopIndex : Math.min(lines.length, 6);
  let bestIndex = 0;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (let index = 0; index < windowEnd; index += 1) {
    const line = lines[index];
    const score = scoreTitleLine(line, index);
    if (score > bestScore) {
      bestScore = score;
      bestIndex = index;
    }
  }

  const selected = new Set<number>([bestIndex]);
  for (const neighbor of [bestIndex - 1, bestIndex + 1]) {
    if (neighbor < 0 || neighbor >= windowEnd) {
      continue;
    }
    const line = lines[neighbor];
    if (scoreTitleLine(line, neighbor) >= bestScore - 1.5) {
      selected.add(neighbor);
    }
  }
  return selected;
}

function scoreTitleLine(line: LineEntry, lineIndex: number): number {
  const tokenCount = line.tokens.length;
  const alphaChars = line.trimmed.replace(/[^A-Za-z]/g, "").length;
  const score =
    Math.min(line.trimmed.length, 140) / 18 +
    Math.min(tokenCount, 12) / 2 +
    Math.max(0, 4 - lineIndex) +
    (alphaChars / Math.max(line.trimmed.length, 1)) * 2 +
    Math.min((line.lineHeight ?? 0) / 4, 3) +
    (line.centered ? 2.5 : 0);

  let penalty = 0;
  if (line.trimmed.length < 16 || tokenCount < 3) {
    penalty += 4;
  }
  if (EMAIL_RE.test(line.trimmed) || HTTP_RE.test(line.trimmed)) {
    penalty += 8;
  }
  if (AFFILIATION_KEYWORDS.test(line.trimmed)) {
    penalty += 5;
  }
  if (TITLE_STOPWORDS.has(firstWord(line.trimmed))) {
    penalty += 12;
  }

  return score - penalty;
}

function assignPseudoFontRanks(lines: LineEntry[], titleLineIndexes: Set<number>): Map<number, number> {
  const ranks = new Map<number, number>();
  let pastTitle = false;
  const measuredHeights = lines.map((line) => line.lineHeight ?? 0).filter((value) => value > 0);
  const averageHeight =
    measuredHeights.reduce((sum, value) => sum + value, 0) / Math.max(measuredHeights.length, 1);

  for (const [index, line] of lines.entries()) {
    const first = firstWord(line.trimmed);
    if (titleLineIndexes.has(index)) {
      ranks.set(index, 3);
      pastTitle = true;
      continue;
    }
    if (first === "abstract" || first === "keywords") {
      ranks.set(index, 2);
      continue;
    }
    if (EMAIL_RE.test(line.trimmed) || HTTP_RE.test(line.trimmed) || AFFILIATION_KEYWORDS.test(line.trimmed)) {
      ranks.set(index, 1);
      continue;
    }
    if ((line.lineHeight ?? 0) > averageHeight * 1.18 || line.centered) {
      ranks.set(index, 2);
      continue;
    }
    if (pastTitle && index <= Math.max(...titleLineIndexes) + 2) {
      ranks.set(index, 2);
      continue;
    }
    ranks.set(index, 1);
  }

  return ranks;
}

function tokenBlockStatus(
  blockIndex: number,
  lineIndex: number,
  tokenIndex: number,
  tokenCount: number,
  lines: LineEntry[],
): string {
  if (tokenIndex === 0) {
    const previous = lines[lineIndex - 1];
    if (!previous || previous.blockIndex !== blockIndex) {
      return "BLOCKSTART";
    }
  }
  if (tokenIndex === tokenCount - 1) {
    const next = lines[lineIndex + 1];
    if (!next || next.blockIndex !== blockIndex) {
      return "BLOCKEND";
    }
  }
  if (tokenIndex === 0 && tokenCount === 1) {
    return "BLOCKSTART";
  }
  return "BLOCKIN";
}

function tokenizeLine(line: string): TokenSpan[] {
  const tokens: TokenSpan[] = [];
  for (const match of line.matchAll(TOKEN_RE)) {
    tokens.push({
      text: match[0],
      start: match.index ?? 0,
    });
  }
  return tokens;
}

function expandUnaryTemplates(rows: string[][], tokenIndex: number, templates: CompiledOnnxMetadata["templates"]): string[] {
  return templates.map((template) => {
    const body = template.raw.split(":", 2)[1] ?? "";
    const parts = body.split("/");
    const values = parts.map((part) => {
      const match = /%x\[(-?\d+),(\d+)\]/.exec(part);
      if (!match) {
        throw new Error(`Unsupported template segment: ${part}`);
      }
      const rowOffset = Number(match[1]);
      const col = Number(match[2]);
      const rowIndex = tokenIndex + rowOffset;
      if (rowIndex < 0) {
        return `_x${rowIndex}`;
      }
      if (rowIndex >= rows.length) {
        return `_x+${rowIndex - rows.length + 1}`;
      }
      return rows[rowIndex][col] ?? "_x";
    });
    return `${template.key}:${values.join("/")}`;
  });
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

function prefix(value: string, count: number): string {
  return value.length < count ? value : value.slice(0, count);
}

function suffix(value: string, count: number): string {
  return value.length < count ? value : value.slice(value.length - count);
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

function firstWord(text: string): string {
  return text.split(/\s+/, 1)[0]?.toLowerCase() ?? "";
}

function looksLikeAuthorLine(line: LineEntry, lexicon: HeaderLexicon): boolean {
  if (line.tokens.length < 2 || line.tokens.length > 12) {
    return false;
  }
  let nameLikeCount = 0;
  for (const token of line.tokens) {
    if (capitalization(token.text) !== "NOCAPS" && (lexicon.isProperName(token.text) || token.text.length > 1)) {
      nameLikeCount += 1;
    }
  }
  return nameLikeCount >= Math.max(2, Math.floor(line.tokens.length / 2));
}

function containsLikelyLocation(tokens: TokenSpan[], lexicon: HeaderLexicon): boolean {
  return tokens.some(
    (token) =>
      lexicon.isLocation(token.text) &&
      !lexicon.isCommon(token.text) &&
      capitalization(token.text) !== "NOCAPS",
  );
}

function leadingWhitespace(value: string): number {
  const match = /^\s*/.exec(value);
  return match?.[0].length ?? 0;
}

function appendField(fields: HeaderFieldMap, key: string, value: string): void {
  if (!fields[key]) {
    fields[key] = [];
  }
  fields[key].push(value);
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

async function loadPlainSet(path: string): Promise<Set<string>> {
  const result = new Set<string>();
  const rl = createInterface({
    input: createReadStream(path, { encoding: "utf8" }),
    crlfDelay: Infinity,
  });

  for await (const line of rl) {
    const raw = line.trim().toLowerCase();
    if (raw) {
      const pieces = raw.split(/[\s,/-]+/).filter(Boolean);
      for (const piece of pieces) {
        result.add(piece);
      }
    }
  }
  return result;
}
