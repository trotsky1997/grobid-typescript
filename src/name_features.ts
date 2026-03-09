import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { CompiledOnnxMetadata } from "./types.js";

const DEFAULT_LEXICON_ROOT = "/home/aka/pdf-parse/grobid/grobid-home/lexicon";
const TOKEN_RE = /[A-Za-z]+(?:[.'’-][A-Za-z]+)*|\d+(?:[.,]\d+)*|[^\s]/g;
const ALL_DIGIT_RE = /^\d+$/;

export type NameParserFlavor = "header" | "citation";

export interface NameFeatureGeneratorOptions {
  lexiconRoot?: string;
}

export interface NameFeatureToken {
  token: string;
  columns: string[];
}

export class NameLexicon {
  readonly commonWords: Set<string>;
  readonly firstNames: Set<string>;
  readonly lastNames: Set<string>;
  readonly titles: Set<string>;
  readonly suffixes: Set<string>;

  private constructor(
    commonWords: Set<string>,
    firstNames: Set<string>,
    lastNames: Set<string>,
    titles: Set<string>,
    suffixes: Set<string>,
  ) {
    this.commonWords = commonWords;
    this.firstNames = firstNames;
    this.lastNames = lastNames;
    this.titles = titles;
    this.suffixes = suffixes;
  }

  static async load(options: NameFeatureGeneratorOptions = {}): Promise<NameLexicon> {
    const lexiconRoot = options.lexiconRoot ?? DEFAULT_LEXICON_ROOT;
    const [commonWords, firstNames, lastNames, titles, suffixes] = await Promise.all([
      loadWordformSet(`${lexiconRoot}/wordforms/english.wf`, 0),
      loadWordformSet(`${lexiconRoot}/names/firstname.5k`, 0, true),
      loadWordformSet(`${lexiconRoot}/names/lastname.5k`, 0, true),
      loadWordformSet(`${lexiconRoot}/names/VincentNgPeopleTitles.txt`, 0, true),
      loadWordformSet(`${lexiconRoot}/names/suffix.txt`, 0, true),
    ]);
    return new NameLexicon(commonWords, firstNames, lastNames, titles, suffixes);
  }

  isCommon(token: string): boolean {
    return this.commonWords.has(token.toLowerCase());
  }

  isFirstName(token: string): boolean {
    return this.firstNames.has(token.toLowerCase());
  }

  isLastName(token: string): boolean {
    return this.lastNames.has(token.toLowerCase());
  }

  isKnownTitle(token: string): boolean {
    return this.titles.has(normalizeLexiconToken(token));
  }

  isKnownSuffix(token: string): boolean {
    return this.suffixes.has(normalizeLexiconToken(token));
  }
}

export class NameFeatureGenerator {
  readonly lexicon: NameLexicon;
  readonly flavor: NameParserFlavor;

  constructor(lexicon: NameLexicon, flavor: NameParserFlavor) {
    this.lexicon = lexicon;
    this.flavor = flavor;
  }

  async buildConcreteFeatures(
    text: string,
    metadata: CompiledOnnxMetadata,
  ): Promise<{ tokens: string[]; rawFeaturesByToken: string[][]; featureColumnsByToken: string[][] }> {
    const rows = this.buildFeatureRows(text);
    const rawFeaturesByToken = rows.map((item, index, allRows) =>
      expandUnaryTemplates(allRows.map((row) => row.columns), index, metadata.templates),
    );
    return {
      tokens: rows.map((item) => item.token),
      rawFeaturesByToken,
      featureColumnsByToken: rows.map((item) => item.columns),
    };
  }

  buildFeatureRows(text: string): NameFeatureToken[] {
    const lines = splitNameLines(text);
    const rows: NameFeatureToken[] = [];

    for (const line of lines) {
      for (const [index, token] of line.entries()) {
        const isAllDigit = ALL_DIGIT_RE.test(token);
        rows.push({
          token,
          columns: [
            token,
            token.toLowerCase(),
            prefix(token, 1),
            prefix(token, 2),
            prefix(token, 3),
            prefix(token, 4),
            suffix(token, 1),
            suffix(token, 2),
            suffix(token, 3),
            suffix(token, 4),
            index === 0 ? "LINESTART" : index === line.length - 1 ? "LINEEND" : "LINEIN",
            isAllDigit ? "NOCAPS" : capitalization(token),
            digitClass(token),
            token.length === 1 ? "1" : "0",
            this.lexicon.isCommon(token) ? "1" : "0",
            this.lexicon.isFirstName(token) ? "1" : "0",
            this.lexicon.isLastName(token) ? "1" : "0",
            this.lexicon.isKnownTitle(token) ? "1" : "0",
            this.lexicon.isKnownSuffix(token) ? "1" : "0",
            punctType(token),
          ],
        });
      }
    }

    return rows;
  }
}

function splitNameLines(text: string): string[][] {
  return text
    .split(/\r?\n/)
    .map((line) => tokenizeLine(line))
    .filter((tokens) => tokens.length > 0);
}

function tokenizeLine(line: string): string[] {
  return Array.from(line.matchAll(TOKEN_RE), (match) => match[0]).filter(Boolean);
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

function prefix(token: string, length: number): string {
  return token.slice(0, Math.min(length, token.length));
}

function suffix(token: string, length: number): string {
  return token.slice(Math.max(0, token.length - length));
}

function capitalization(token: string): string {
  if (/^[A-Z]+$/.test(token)) {
    return "ALLCAP";
  }
  if (/^[A-Z]/.test(token)) {
    return "INITCAP";
  }
  return "NOCAPS";
}

function digitClass(token: string): string {
  if (ALL_DIGIT_RE.test(token)) {
    return "ALLDIGIT";
  }
  if (/\d/.test(token)) {
    return "CONTAINDIGIT";
  }
  return "NODIGIT";
}

function punctType(token: string): string {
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
  if (/^[^\w\s]+$/.test(token)) {
    return "PUNCT";
  }
  return "NOPUNCT";
}

function normalizeLexiconToken(token: string): string {
  return token.toLowerCase().replace(/\.+$/g, "");
}

async function loadWordformSet(path: string, column = 0, lower = false): Promise<Set<string>> {
  const out = new Set<string>();
  const rl = createInterface({
    input: createReadStream(path, { encoding: "utf8" }),
    crlfDelay: Infinity,
  });

  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }
    const parts = trimmed.split(/\t+/);
    const raw = parts[column] ?? parts[0] ?? "";
    const value = raw.trim();
    if (!value) {
      continue;
    }
    out.add(lower ? normalizeLexiconToken(value) : value.toLowerCase());
  }

  return out;
}
