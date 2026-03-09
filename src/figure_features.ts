import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { buildLayoutDocument, LayoutDocument, LayoutLine, LayoutToken } from './layout_document.js';
import { PdfLayoutDocument } from './pdf_layout.js';
import { CompiledOnnxMetadata, SequenceItemOrigin } from './types.js';

const DEFAULT_LEXICON_ROOT = '/home/aka/pdf-parse/grobid/grobid-home/lexicon';
const TOKEN_RE = /https?:\/\/\S+|www\.\S+|[A-Za-z]+(?:[.'’-][A-Za-z0-9]+)*|\d+(?:[.,]\d+)*|[^\s]/g;
const MONTHS = new Set(['january','february','march','april','may','june','july','august','september','october','november','december','jan','feb','mar','apr','may','jun','jul','aug','sep','sept','oct','nov','dec']);

export class FigureLexicon {
  readonly commonWords!: Set<string>;
  readonly firstNames!: Set<string>;
  readonly lastNames!: Set<string>;

  private constructor(payload: FigureLexicon) { Object.assign(this, payload); }

  static async load(lexiconRoot = DEFAULT_LEXICON_ROOT): Promise<FigureLexicon> {
    const [commonWords, firstNames, lastNames] = await Promise.all([
      loadWordSet(`${lexiconRoot}/wordforms/english.wf`),
      loadWordSet(`${lexiconRoot}/names/firstname.5k`),
      loadWordSet(`${lexiconRoot}/names/lastname.5k`),
    ]);
    return new FigureLexicon({ commonWords, firstNames, lastNames } as FigureLexicon);
  }
}

export class FigureFeatureGenerator {
  constructor(readonly lexicon: FigureLexicon) {}

  async buildConcreteFeatures(text: string, metadata: CompiledOnnxMetadata): Promise<{ tokens: string[]; rawFeaturesByToken: string[][]; featureColumnsByToken: string[][]; origins?: SequenceItemOrigin[] }> {
    const rows = buildFallbackRows(text, this.lexicon);
    return {
      tokens: rows.map((row) => row.token),
      rawFeaturesByToken: rows.map((_, index, allRows) => expandUnaryTemplates(allRows.map((row) => row.columns), index, metadata.templates)),
      featureColumnsByToken: rows.map((row) => row.columns),
      origins: rows.map((row) => row.origin),
    };
  }

  async buildConcreteFeaturesFromLayout(layout: PdfLayoutDocument, metadata: CompiledOnnxMetadata): Promise<{ tokens: string[]; rawFeaturesByToken: string[][]; featureColumnsByToken: string[][]; origins?: SequenceItemOrigin[] }> {
    const rows = buildLayoutRows(buildLayoutDocument(layout), this.lexicon);
    return {
      tokens: rows.map((row) => row.token),
      rawFeaturesByToken: rows.map((_, index, allRows) => expandUnaryTemplates(allRows.map((row) => row.columns), index, metadata.templates)),
      featureColumnsByToken: rows.map((row) => row.columns),
      origins: rows.map((row) => row.origin),
    };
  }
}

function buildLayoutRows(layout: LayoutDocument, lexicon: FigureLexicon): Array<{ token: string; columns: string[]; origin: SequenceItemOrigin }> {
  const tokens = layout.pages.flatMap((page) => page.readingOrderLines.flatMap((line) => line.tokens.map((token, tokenIndex) => ({ page, line, token, tokenIndex }))));
  let currentFont = '';
  let currentFontSize = -1;
  return tokens.map((entry, index) => {
    const text = entry.token.text.trim();
    const fontKey = `${entry.token.bold ? 'b' : ''}${entry.token.italic ? 'i' : ''}:${entry.token.fontSize}`;
    const fontStatus = currentFont && currentFont === fontKey ? 'SAMEFONT' : 'NEWFONT';
    const fontSize = currentFontSize === -1 ? 'HIGHERFONT' : entry.token.fontSize > currentFontSize ? 'HIGHERFONT' : entry.token.fontSize < currentFontSize ? 'LOWERFONT' : 'SAMEFONTSIZE';
    currentFont = fontKey;
    currentFontSize = entry.token.fontSize;
    const lower = normalizeToken(text);
    return {
      token: text,
      columns: [
        text,
        text.toLowerCase(),
        prefix(text,1),prefix(text,2),prefix(text,3),prefix(text,4),
        suffix(text,1),suffix(text,2),suffix(text,3),suffix(text,4),
        entry.tokenIndex === 0 ? 'BLOCKSTART' : entry.tokenIndex === entry.line.tokens.length - 1 ? 'BLOCKEND' : 'BLOCKIN',
        entry.tokenIndex === 0 ? 'LINESTART' : entry.tokenIndex === entry.line.tokens.length - 1 ? 'LINEEND' : 'LINEIN',
        entry.line.lineIndexInPage === 0 ? 'PAGESTART' : entry.line.lineIndexInPage === entry.page.lines.length - 1 ? 'PAGEEND' : 'PAGEIN',
        fontStatus,
        fontSize,
        entry.token.bold ? '1' : '0',
        entry.token.italic ? '1' : '0',
        /^\d+$/.test(text) ? 'NOCAPS' : capitalization(text),
        digitClass(text),
        text.length === 1 ? '1' : '0',
        (lexicon.firstNames.has(lower) || lexicon.lastNames.has(lower)) ? '1' : '0',
        lexicon.commonWords.has(lower) ? '1' : '0',
        lexicon.firstNames.has(lower) ? '1' : '0',
        /\b(?:19|20)\d{2}\b/.test(text) ? '1' : '0',
        MONTHS.has(lower) ? '1' : '0',
        /@/.test(text) ? '1' : '0',
      ],
      origin: {
        pageIndex: entry.line.pageIndex,
        blockIndex: entry.line.blockIndex,
        lineIndex: entry.line.lineIndexInPage,
        columnIndex: entry.line.columnIndex,
        bbox: { x: entry.token.x, y: entry.token.y, width: entry.token.width, height: entry.token.height },
      },
    };
  }).filter((row) => row.token);
}

function buildFallbackRows(text: string, lexicon: FigureLexicon): Array<{ token: string; columns: string[]; origin: SequenceItemOrigin }> {
  const lines = text.split(/\r?\n/).map((line) => Array.from(line.matchAll(TOKEN_RE), (m) => m[0]).filter(Boolean)).filter((line) => line.length > 0);
  const out: Array<{ token: string; columns: string[]; origin: SequenceItemOrigin }> = [];
  let idx = 0;
  for (const [lineIndex, line] of lines.entries()) {
    for (const [tokenIndex, token] of line.entries()) {
      const lower = normalizeToken(token);
      out.push({
        token,
        columns: [
          token, token.toLowerCase(), prefix(token,1), prefix(token,2), prefix(token,3), prefix(token,4), suffix(token,1), suffix(token,2), suffix(token,3), suffix(token,4),
          tokenIndex === 0 ? 'BLOCKSTART' : tokenIndex === line.length - 1 ? 'BLOCKEND' : 'BLOCKIN',
          tokenIndex === 0 ? 'LINESTART' : tokenIndex === line.length - 1 ? 'LINEEND' : 'LINEIN',
          lineIndex === 0 ? 'PAGESTART' : lineIndex === lines.length - 1 ? 'PAGEEND' : 'PAGEIN',
          'SAMEFONT','SAMEFONTSIZE','0','0', /^\d+$/.test(token) ? 'NOCAPS' : capitalization(token), digitClass(token), token.length === 1 ? '1' : '0',
          (lexicon.firstNames.has(lower) || lexicon.lastNames.has(lower)) ? '1' : '0', lexicon.commonWords.has(lower) ? '1' : '0', lexicon.firstNames.has(lower) ? '1' : '0', /\b(?:19|20)\d{2}\b/.test(token) ? '1' : '0', MONTHS.has(lower) ? '1' : '0', /@/.test(token) ? '1' : '0'
        ],
        origin: { lineIndex, blockIndex: 0, pageIndex: 0, columnIndex: 0 },
      });
      idx += 1;
    }
  }
  return out;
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

function normalizeToken(token: string): string { return token.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''); }
function prefix(token: string, length: number): string { return token.slice(0, Math.min(token.length, length)); }
function suffix(token: string, length: number): string { return token.slice(Math.max(0, token.length - length)); }
function capitalization(token: string): string { return /^[A-Z]+$/.test(token) ? 'ALLCAPS' : /^[A-Z]/.test(token) ? 'INITCAP' : 'NOCAPS'; }
function digitClass(token: string): string { return /^\d+$/.test(token) ? 'ALLDIGIT' : /\d/.test(token) ? 'CONTAINDIGIT' : 'NODIGIT'; }

async function loadWordSet(path: string): Promise<Set<string>> {
  const set = new Set<string>();
  const rl = createInterface({ input: createReadStream(path, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of rl) {
    const value = line.trim();
    if (!value || value.startsWith('#')) continue;
    set.add(normalizeToken(value));
  }
  return set;
}
