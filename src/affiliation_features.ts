import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { CompiledOnnxMetadata } from "./types.js";

const DEFAULT_LEXICON_ROOT = "/home/aka/pdf-parse/grobid/grobid-home/lexicon";
const TOKEN_RE = /[A-Za-z]+(?:[.'’-][A-Za-z0-9]+)*|\d+(?:[.,]\d+)*|[^\s]/g;

export class AffiliationLexicon {
  readonly commonWords!: Set<string>;
  readonly firstNames!: Set<string>;
  readonly placePhrases!: string[][];
  readonly countryPhrases!: string[][];

  private constructor(payload: AffiliationLexicon) {
    Object.assign(this, payload);
  }

  static async load(lexiconRoot = DEFAULT_LEXICON_ROOT): Promise<AffiliationLexicon> {
    const [commonWords, firstNames, places, countries] = await Promise.all([
      loadWordSet(`${lexiconRoot}/wordforms/english.wf`),
      loadWordSet(`${lexiconRoot}/names/firstname.5k`),
      loadPhraseSet(`${lexiconRoot}/places/location.txt`),
      loadPhraseSet(`${lexiconRoot}/countries/location.country`),
    ]);
    return new AffiliationLexicon({
      commonWords,
      firstNames,
      placePhrases: places,
      countryPhrases: countries,
    } as AffiliationLexicon);
  }
}

export class AffiliationFeatureGenerator {
  constructor(readonly lexicon: AffiliationLexicon) {}

  async buildConcreteFeatures(text: string, metadata: CompiledOnnxMetadata): Promise<{ tokens: string[]; rawFeaturesByToken: string[][]; featureColumnsByToken: string[][] }> {
    const rows = this.buildFeatureRows(text);
    return {
      tokens: rows.map((row) => row[0]),
      rawFeaturesByToken: rows.map((_, index, all) => expandUnaryTemplates(all, index, metadata.templates)),
      featureColumnsByToken: rows,
    };
  }

  buildFeatureRows(text: string): string[][] {
    const lines = splitLines(text);
    const flatTokens = lines.flat();
    const lowered = flatTokens.map(normalizeToken);
    const placeHits = matchPhrases(lowered, this.lexicon.placePhrases);
    const countryHits = matchPhrases(lowered, this.lexicon.countryPhrases);

    const rows: string[][] = [];
    let globalIndex = 0;
    for (const line of lines) {
      for (const [index, token] of line.entries()) {
        rows.push([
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
          /^\d+$/.test(token) ? "NOCAPS" : capitalization(token),
          digitClass(token),
          token.length === 1 ? "1" : "0",
          looksLikeProperName(token) ? "1" : "0",
          this.lexicon.commonWords.has(lowered[globalIndex]) ? "1" : "0",
          this.lexicon.firstNames.has(lowered[globalIndex]) ? "1" : "0",
          placeHits.has(globalIndex) ? "1" : "0",
          countryHits.has(globalIndex) ? "1" : "0",
          punctType(token),
          wordShape(token),
        ]);
        globalIndex += 1;
      }
    }
    return rows;
  }
}

function splitLines(text: string): string[][] {
  return text
    .split(/\r?\n/)
    .map((line) => Array.from(line.matchAll(TOKEN_RE), (match) => match[0]).filter(Boolean))
    .filter((tokens) => tokens.length > 0);
}

function expandUnaryTemplates(rows: string[][], tokenIndex: number, templates: CompiledOnnxMetadata["templates"]): string[] {
  return templates.map((template) => {
    const body = template.raw.split(":", 2)[1] ?? "";
    const values = body.split("/").map((part) => {
      const match = /%x\[(-?\d+),(\d+)\]/.exec(part);
      if (!match) throw new Error(`Unsupported template segment: ${part}`);
      const rowIndex = tokenIndex + Number(match[1]);
      const col = Number(match[2]);
      if (rowIndex < 0) return `_x${rowIndex}`;
      if (rowIndex >= rows.length) return `_x+${rowIndex - rows.length + 1}`;
      return rows[rowIndex][col] ?? "_x";
    });
    return `${template.key}:${values.join("/")}`;
  });
}

function matchPhrases(tokens: string[], phrases: string[][]): Set<number> {
  const out = new Set<number>();
  for (const phrase of phrases) {
    if (!phrase.length || phrase.length > tokens.length) continue;
    for (let i = 0; i <= tokens.length - phrase.length; i += 1) {
      let ok = true;
      for (let j = 0; j < phrase.length; j += 1) {
        if (tokens[i + j] !== phrase[j]) { ok = false; break; }
      }
      if (ok) for (let j = 0; j < phrase.length; j += 1) out.add(i + j);
    }
  }
  return out;
}

function normalizeToken(token: string): string { return token.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""); }
function prefix(token: string, length: number): string { return token.slice(0, Math.min(token.length, length)); }
function suffix(token: string, length: number): string { return token.slice(Math.max(0, token.length - length)); }
function capitalization(token: string): string { return /^[A-Z]+$/.test(token) ? "ALLCAPS" : /^[A-Z]/.test(token) ? "INITCAP" : "NOCAPS"; }
function digitClass(token: string): string { return /^\d+$/.test(token) ? "ALLDIGIT" : /\d/.test(token) ? "CONTAINDIGIT" : "NODIGIT"; }
function punctType(token: string): string {
  if (token === "(" || token === "[") return "OPENBRACKET";
  if (token === ")" || token === "]") return "ENDBRACKET";
  if (token === ".") return "DOT";
  if (token === ",") return "COMMA";
  if (token === "-") return "HYPHEN";
  if (token === "\"" || token === "'" || token === "`") return "QUOTE";
  return /^[^\w\s]+$/.test(token) ? "PUNCT" : "NOPUNCT";
}
function wordShape(token: string): string {
  return token
    .replace(/[A-Z]/g, "X")
    .replace(/[a-z]/g, "x")
    .replace(/\d/g, "d");
}
function looksLikeProperName(token: string): boolean { return /^[A-Z][A-Za-z]+/.test(token); }

async function loadWordSet(path: string): Promise<Set<string>> {
  const set = new Set<string>();
  const rl = createInterface({ input: createReadStream(path, { encoding: "utf8" }), crlfDelay: Infinity });
  for await (const line of rl) {
    const value = line.trim();
    if (!value || value.startsWith("#")) continue;
    set.add(normalizeToken(value));
  }
  return set;
}

async function loadPhraseSet(path: string): Promise<string[][]> {
  const phrases: string[][] = [];
  const rl = createInterface({ input: createReadStream(path, { encoding: "utf8" }), crlfDelay: Infinity });
  for await (const line of rl) {
    const value = line.trim();
    if (!value || value.startsWith("#")) continue;
    const tokens = Array.from(value.matchAll(TOKEN_RE), (match) => normalizeToken(match[0])).filter(Boolean);
    if (tokens.length > 0 && tokens.length <= 8) phrases.push(tokens);
  }
  return phrases;
}
