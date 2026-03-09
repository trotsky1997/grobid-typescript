import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { CompiledOnnxMetadata, SequenceItemOrigin } from "./types.js";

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
  "oct",
  "nov",
  "dec",
]);

const TOKEN_RE = /https?:\/\/\S+|www\.\S+|[A-Za-z]+(?:[.'’-][A-Za-z0-9]+)*|\d+(?:[.,]\d+)*|[^\s]/g;
const YEAR_RE = /[1,2][0-9][0-9][0-9]/;
const HTTP_RE = /http(s)?/i;
const PUNCT_RE = /^[,:;?.]+$/;
const ALL_DIGIT_RE = /^\d+$/;

export interface ReferenceFeatureGeneratorOptions {
  lexiconRoot?: string;
}

export interface ReferenceFeatureToken {
  token: string;
  columns: string[];
  origin?: SequenceItemOrigin;
}

export class ReferenceLexicon {
  readonly commonWords: Set<string>;
  readonly firstNames: Set<string>;
  readonly lastNames: Set<string>;

  private constructor(commonWords: Set<string>, firstNames: Set<string>, lastNames: Set<string>) {
    this.commonWords = commonWords;
    this.firstNames = firstNames;
    this.lastNames = lastNames;
  }

  static async load(options: ReferenceFeatureGeneratorOptions = {}): Promise<ReferenceLexicon> {
    const lexiconRoot = options.lexiconRoot ?? DEFAULT_LEXICON_ROOT;
    const [commonWords, firstNames, lastNames] = await Promise.all([
      loadWordformSet(`${lexiconRoot}/wordforms/english.wf`, 0),
      loadWordformSet(`${lexiconRoot}/names/firstname.5k`, 0, true),
      loadWordformSet(`${lexiconRoot}/names/lastname.5k`, 0, true),
    ]);
    return new ReferenceLexicon(commonWords, firstNames, lastNames);
  }

  isCommon(token: string): boolean {
    return this.commonWords.has(token.toLowerCase());
  }

  isProperName(token: string): boolean {
    const lower = token.toLowerCase();
    return this.firstNames.has(lower) || this.lastNames.has(lower);
  }
}

export class ReferenceFeatureGenerator {
  readonly lexicon: ReferenceLexicon;

  constructor(lexicon: ReferenceLexicon) {
    this.lexicon = lexicon;
  }

  async buildConcreteFeatures(
    text: string,
    metadata: CompiledOnnxMetadata,
    lineOrigins?: SequenceItemOrigin[],
  ): Promise<{ tokens: string[]; rawFeaturesByToken: string[][]; featureColumnsByToken: string[][]; origins?: SequenceItemOrigin[] }> {
    const featureTokens = this.buildFeatureRows(text, lineOrigins);
    const rawFeaturesByToken = featureTokens.map((item, index, rows) =>
      expandUnaryTemplates(rows.map((row) => row.columns), index, metadata.templates),
    );
    return {
      tokens: featureTokens.map((item) => item.token),
      rawFeaturesByToken,
      featureColumnsByToken: featureTokens.map((item) => item.columns),
      origins: featureTokens.map((item) => item.origin ?? {}),
    };
  }

  buildFeatureRows(text: string, lineOrigins?: SequenceItemOrigin[]): ReferenceFeatureToken[] {
    const lineEntries = text
      .split(/\r?\n/)
      .map((line, lineIndex) => ({
        raw: line,
        leadingSpaces: leadingWhitespace(line),
        tokens: tokenizeLine(line),
        origin: lineOrigins?.[lineIndex],
      }))
      .filter((entry) => entry.tokens.length > 0);

    if (lineEntries.length === 0) {
      return [];
    }

    const maxLineLength = Math.max(...lineEntries.map((entry) => entry.raw.length), 1);
    const allTokens = lineEntries.flatMap((entry) => entry.tokens);
    const globalLastIndex = allTokens.length - 1;
    const out: ReferenceFeatureToken[] = [];
    let globalIndex = 0;
    let previousLeadingSpaces = lineEntries[0].leadingSpaces;

    for (const [lineIndex, entry] of lineEntries.entries()) {
      const punctuationProfile = punctuationProfileForLine(entry.raw);
      const lineLength = linearScaling(entry.raw.length, maxLineLength, 10);
      const isIndented = lineIndex > 0 && entry.leadingSpaces - previousLeadingSpaces > 1;
      previousLeadingSpaces = entry.leadingSpaces;

      for (const [tokenIndex, token] of entry.tokens.entries()) {
        const endPosition = token.start + token.text.length;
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
          tokenIndex === 0 ? "LINESTART" : tokenIndex === entry.tokens.length - 1 ? "LINEEND" : "LINEIN",
          isIndented ? "LINEINDENT" : "ALIGNEDLEFT",
          capitalization(token.text),
          digitClass(token.text),
          token.text.length === 1 ? "1" : "0",
          this.lexicon.isProperName(token.text) ? "1" : "0",
          this.lexicon.isCommon(token.text) ? "1" : "0",
          "0",
          "0",
          YEAR_RE.test(token.text) ? "1" : "0",
          MONTHS.has(token.text.toLowerCase()) ? "1" : "0",
          HTTP_RE.test(token.text) ? "1" : "0",
          punctType(token.text),
          String(linearScaling(endPosition, entry.raw.length, 10)),
          String(lineLength),
          globalIndex === 0 ? "BLOCKSTART" : globalIndex === globalLastIndex ? "BLOCKEND" : "BLOCKIN",
          punctuationProfile.length === 0 ? "no" : String(Math.min(punctuationProfile.length, 10)),
        ];

        out.push({
          token: token.text,
          columns: columns.slice(0, 26),
          origin: entry.origin,
        });
        globalIndex += 1;
      }
    }

    return out;
  }
}

interface LineToken {
  text: string;
  start: number;
}

function tokenizeLine(line: string): LineToken[] {
  const tokens: LineToken[] = [];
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
  if (token.length > 0 && token[0] === token[0].toUpperCase() && token[0] !== token[0].toLowerCase()) {
    if (testAllCapital(token)) {
      return "ALLCAP";
    }
    return "INITCAP";
  }
  if (testAllCapital(token)) {
    return "ALLCAP";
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

function linearScaling(pos: number, total: number, bins: number): number {
  if (pos >= total) {
    return bins;
  }
  if (pos <= 0) {
    return 0;
  }
  return Math.trunc((pos / total) * bins);
}

function punctuationProfileForLine(line: string): string {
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
  return out;
}

function prefix(value: string, count: number): string {
  return value.length < count ? value : value.slice(0, count);
}

function suffix(value: string, count: number): string {
  return value.length < count ? value : value.slice(value.length - count);
}

function leadingWhitespace(value: string): number {
  const match = /^\s*/.exec(value);
  return match?.[0].length ?? 0;
}

async function loadWordformSet(path: string, column: number, uppercase = false): Promise<Set<string>> {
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
    const raw = (parts[column] ?? "").trim();
    if (!raw) {
      continue;
    }
    result.add(uppercase ? raw.toLowerCase() : raw.toLowerCase());
  }
  return result;
}
