import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { CompiledOnnxMetadata } from "./types.js";

const DEFAULT_LEXICON_ROOT = "/home/aka/pdf-parse/grobid/grobid-home/lexicon";
const TOKEN_RE = /https?:\/\/\S+|www\.\S+|[A-Za-z]+(?:[.'’-][A-Za-z0-9]+)*|\d+(?:[.,]\d+)*|[^\s]/g;
const DOI_RE = /(10\.\d{4,5}\/[\S]+[^;,.\s])/i;
const ARXIV_RE = /(arXiv\s?(?:\.org)?\s?:\s?\d{4}\s?\.\s?\d{4,5}(?:v\d+)?)/i;
const PMID_RE = /((PMID)|(Pub(?:\s)?Med(?:\s)?(?:ID)?))(\s)?(\:)?(\s)*(\d{1,8})/i;
const PMCID_RE = /((PMC\s?(ID)?)|(Pub(?:\s)?Med(?:\s)?(?:Central)?(?:\s)?(?:ID)?))(\s)?(\:)?(\s)*(\d{1,9})/i;
const ISSN_RE = /\b\d{4}-\d{3}[\dX]\b/i;
const ISBN_RE = /\b(?:97[89][-\s]?)?\d[\d-\s]{8,16}[\dX]\b/i;

export class CitationLexicon {
  readonly commonWords!: Set<string>;
  readonly firstNames!: Set<string>;
  readonly lastNames!: Set<string>;
  readonly journalPhrases!: string[][];
  readonly abbrevJournalPhrases!: string[][];
  readonly conferencePhrases!: string[][];
  readonly publisherPhrases!: string[][];
  readonly locationPhrases!: string[][];
  readonly collaborationPhrases!: string[][];

  private constructor(payload: CitationLexicon) {
    Object.assign(this, payload);
  }

  static async load(lexiconRoot = DEFAULT_LEXICON_ROOT): Promise<CitationLexicon> {
    const [commonWords, firstNames, lastNames, journals, abbrev, proceedings, publishers, locations, countries, collaborations] =
      await Promise.all([
        loadWordSet(`${lexiconRoot}/wordforms/english.wf`),
        loadWordSet(`${lexiconRoot}/names/firstname.5k`),
        loadWordSet(`${lexiconRoot}/names/lastname.5k`),
        loadPhraseSet(`${lexiconRoot}/journals/journals.txt`),
        loadPhraseSet(`${lexiconRoot}/journals/abbrev_journals.txt`),
        loadPhraseSet(`${lexiconRoot}/journals/proceedings.txt`),
        loadPhraseSet(`${lexiconRoot}/publishers/publishers.txt`),
        loadPhraseSet(`${lexiconRoot}/places/location.txt`),
        loadPhraseSet(`${lexiconRoot}/countries/location.country`),
        loadPhraseSet(`${lexiconRoot}/organisations/collaborations.txt`),
      ]);
    return new CitationLexicon({
      commonWords,
      firstNames,
      lastNames,
      journalPhrases: journals,
      abbrevJournalPhrases: abbrev,
      conferencePhrases: proceedings,
      publisherPhrases: publishers,
      locationPhrases: locations.concat(countries),
      collaborationPhrases: collaborations,
    } as CitationLexicon);
  }
}

export class CitationFeatureGenerator {
  constructor(readonly lexicon: CitationLexicon) {}

  async buildConcreteFeatures(text: string, metadata: CompiledOnnxMetadata): Promise<{ tokens: string[]; rawFeaturesByToken: string[][]; featureColumnsByToken: string[][] }> {
    const rows = this.buildFeatureRows(text);
    return {
      tokens: rows.map((row) => row[0]),
      rawFeaturesByToken: rows.map((_, index, all) => expandUnaryTemplates(all, index, metadata.templates)),
      featureColumnsByToken: rows,
    };
  }

  buildFeatureRows(text: string): string[][] {
    const tokens = Array.from(text.matchAll(TOKEN_RE), (match) => match[0]).filter(Boolean);
    const lowerTokens = tokens.map(normalizeToken);
    const journalHits = matchPhrases(lowerTokens, this.lexicon.journalPhrases);
    const abbrevHits = matchPhrases(lowerTokens, this.lexicon.abbrevJournalPhrases);
    const conferenceHits = matchPhrases(lowerTokens, this.lexicon.conferencePhrases);
    const publisherHits = matchPhrases(lowerTokens, this.lexicon.publisherPhrases);
    const locationHits = matchPhrases(lowerTokens, this.lexicon.locationPhrases);
    const collaborationHits = matchPhrases(lowerTokens, this.lexicon.collaborationPhrases);

    return tokens.map((token, index) => [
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
      index === 0 ? "LINESTART" : index === tokens.length - 1 ? "LINEEND" : "LINEIN",
      /^\d+$/.test(token) ? "NOCAPS" : capitalization(token),
      digitClass(token),
      token.length === 1 ? "1" : "0",
      (this.lexicon.firstNames.has(lowerTokens[index]) || this.lexicon.lastNames.has(lowerTokens[index])) ? "1" : "0",
      this.lexicon.commonWords.has(lowerTokens[index]) ? "1" : "0",
      this.lexicon.firstNames.has(lowerTokens[index]) ? "1" : "0",
      this.lexicon.lastNames.has(lowerTokens[index]) ? "1" : "0",
      locationHits.has(index) ? "1" : "0",
      /\b[12]\d{3}\b/.test(token) ? "1" : "0",
      MONTHS.has(lowerTokens[index]) ? "1" : "0",
      /https?:|www\./i.test(token) ? "1" : "0",
      collaborationHits.has(index) ? "1" : "0",
      journalHits.has(index) || abbrevHits.has(index) ? "1" : "0",
      conferenceHits.has(index) ? "1" : "0",
      publisherHits.has(index) ? "1" : "0",
      isIdentifierToken(token) ? "1" : "0",
      punctType(token),
      String(linearScaling(index, tokens.length, 12)),
    ]);
  }
}

const MONTHS = new Set(["january","february","march","april","may","june","july","august","september","october","november","december","jan","feb","mar","apr","may","jun","jul","aug","sep","sept","oct","nov","dec"]);

function matchPhrases(tokens: string[], phrases: string[][]): Set<number> {
  const hits = new Set<number>();
  for (const phrase of phrases) {
    if (phrase.length === 0 || phrase.length > tokens.length) continue;
    for (let i = 0; i <= tokens.length - phrase.length; i += 1) {
      let ok = true;
      for (let j = 0; j < phrase.length; j += 1) {
        if (tokens[i + j] !== phrase[j]) { ok = false; break; }
      }
      if (ok) for (let j = 0; j < phrase.length; j += 1) hits.add(i + j);
    }
  }
  return hits;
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

function linearScaling(value: number, total: number, bins: number): number {
  if (total <= 1) return 0;
  return Math.max(0, Math.min(bins - 1, Math.floor((value / Math.max(total - 1, 1)) * bins)));
}

function normalizeToken(token: string): string { return token.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""); }
function prefix(token: string, length: number): string { return token.slice(0, Math.min(token.length, length)); }
function suffix(token: string, length: number): string { return token.slice(Math.max(0, token.length - length)); }
function capitalization(token: string): string { return /^[A-Z]+$/.test(token) ? "ALLCAP" : /^[A-Z]/.test(token) ? "INITCAP" : "NOCAPS"; }
function digitClass(token: string): string { return /^\d+$/.test(token) ? "ALLDIGIT" : /\d/.test(token) ? "CONTAINSDIGITS" : "NODIGIT"; }
function punctType(token: string): string {
  if (token === "(" || token === "[") return "OPENBRACKET";
  if (token === ")" || token === "]") return "ENDBRACKET";
  if (token === ".") return "DOT";
  if (token === ",") return "COMMA";
  if (token === "-") return "HYPHEN";
  if (token === "\"" || token === "'" || token === "`") return "QUOTE";
  return /^[^\w\s]+$/.test(token) ? "PUNCT" : "NOPUNCT";
}
function isIdentifierToken(token: string): boolean {
  return DOI_RE.test(token) || ARXIV_RE.test(token) || PMID_RE.test(token) || PMCID_RE.test(token) || ISSN_RE.test(token) || ISBN_RE.test(token);
}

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
