import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { CompiledOnnxMetadata } from './types.js';

const DEFAULT_LEXICON_ROOT = '/home/aka/pdf-parse/grobid/grobid-home/lexicon';
const TOKEN_RE = /https?:\/\/\S+|www\.\S+|[A-Za-z]+(?:[.'’-][A-Za-z0-9]+)*|\d+(?:[.,]\d+)*|[^\s]/g;

export class FundingLexicon {
  readonly funders!: string[][];
  readonly infrastructures!: string[][];
  private constructor(payload: FundingLexicon) { Object.assign(this, payload); }

  static async load(lexiconRoot = DEFAULT_LEXICON_ROOT): Promise<FundingLexicon> {
    const [funders, infrastructures] = await Promise.all([
      loadPhraseSet(`${lexiconRoot}/funders/funders.txt`).catch(() => []),
      loadPhraseSet(`${lexiconRoot}/funders/infrastructures.txt`).catch(() => []),
    ]);
    return new FundingLexicon({ funders, infrastructures } as FundingLexicon);
  }
}

export class FundingFeatureGenerator {
  constructor(readonly lexicon: FundingLexicon) {}

  async buildConcreteFeatures(text: string, metadata: CompiledOnnxMetadata): Promise<{ tokens: string[]; rawFeaturesByToken: string[][]; featureColumnsByToken: string[][] }> {
    const rows = this.buildFeatureRows(text);
    return {
      tokens: rows.map((row) => row[0]),
      rawFeaturesByToken: rows.map((_, index, all) => expandUnaryTemplates(all, index, metadata.templates)),
      featureColumnsByToken: rows,
    };
  }

  buildFeatureRows(text: string): string[][] {
    const lines = text.split(/\r?\n/).map((line) => Array.from(line.matchAll(TOKEN_RE), (m) => m[0]).filter(Boolean)).filter((line) => line.length > 0);
    const flat = lines.flat().map((token) => normalizeToken(token));
    const funderHits = matchPhrases(flat, this.lexicon.funders);
    const infraHits = matchPhrases(flat, this.lexicon.infrastructures);
    const rows: string[][] = [];
    let global = 0;
    for (const line of lines) {
      for (const [i, token] of line.entries()) {
        rows.push([
          token,
          token.toLowerCase(),
          prefix(token,1), prefix(token,2), prefix(token,3), prefix(token,4), suffix(token,1), suffix(token,2), suffix(token,3), suffix(token,4),
          i === 0 ? 'LINESTART' : i === line.length - 1 ? 'LINEEND' : 'LINEIN',
          /^\d+$/.test(token) ? 'NOCAPS' : capitalization(token),
          digitClass(token),
          token.length === 1 ? '1' : '0',
          funderHits.has(global) ? '1' : '0',
          infraHits.has(global) ? '1' : '0',
          punctType(token),
        ]);
        global += 1;
      }
    }
    return rows;
  }
}

function expandUnaryTemplates(rows: string[][], index: number, templates: CompiledOnnxMetadata['templates']): string[] {
  return templates.map((template) => `${template.key}:${(template.raw.split(':',2)[1] ?? '').split('/').map((part) => {
    const match = /%x\[(-?\d+),(\d+)\]/.exec(part);
    if (!match) throw new Error(`Unsupported template segment: ${part}`);
    const rowIndex = index + Number(match[1]);
    const col = Number(match[2]);
    if (rowIndex < 0) return `_x${rowIndex}`;
    if (rowIndex >= rows.length) return `_x+${rowIndex - rows.length + 1}`;
    return rows[rowIndex][col] ?? '_x';
  }).join('/')}`);
}

function matchPhrases(tokens: string[], phrases: string[][]): Set<number> {
  const out = new Set<number>();
  for (const phrase of phrases) {
    if (!phrase.length || phrase.length > tokens.length) continue;
    for (let i = 0; i <= tokens.length - phrase.length; i += 1) {
      let ok = true;
      for (let j = 0; j < phrase.length; j += 1) { if (tokens[i+j] !== phrase[j]) { ok = false; break; } }
      if (ok) for (let j = 0; j < phrase.length; j += 1) out.add(i+j);
    }
  }
  return out;
}
function normalizeToken(token: string): string { return token.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''); }
function prefix(token: string, n: number): string { return token.slice(0, Math.min(token.length, n)); }
function suffix(token: string, n: number): string { return token.slice(Math.max(0, token.length - n)); }
function capitalization(token: string): string { return /^[A-Z]+$/.test(token) ? 'ALLCAPS' : /^[A-Z]/.test(token) ? 'INITCAP' : 'NOCAPS'; }
function digitClass(token: string): string { return /^\d+$/.test(token) ? 'ALLDIGIT' : /\d/.test(token) ? 'CONTAINDIGIT' : 'NODIGIT'; }
function punctType(token: string): string { if (token === '(' || token === '[') return 'OPENBRACKET'; if (token === ')' || token === ']') return 'ENDBRACKET'; if (token === '.') return 'DOT'; if (token === ',') return 'COMMA'; if (token === '-') return 'HYPHEN'; if (token === '"' || token === "'" || token === '`') return 'QUOTE'; return /^[^\w\s]+$/.test(token) ? 'PUNCT' : 'NOPUNCT'; }
async function loadPhraseSet(path: string): Promise<string[][]> { const out: string[][] = []; const rl = createInterface({ input: createReadStream(path, { encoding: 'utf8' }), crlfDelay: Infinity }); for await (const line of rl) { const value = line.trim(); if (!value || value.startsWith('#')) continue; const tokens = Array.from(value.matchAll(TOKEN_RE), (m) => normalizeToken(m[0])).filter(Boolean); if (tokens.length) out.push(tokens); } return out; }
