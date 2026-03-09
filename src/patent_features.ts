import { SequenceItemOrigin, CompiledOnnxMetadata } from "./types.js";

const TOKEN_RE = /https?:\/\/\S+|www\.\S+|[A-Za-z]+(?:[.'’-][A-Za-z0-9]+)*|\d+(?:[.,]\d+)*|[^\s]/g;

export class PatentCitationFeatureGenerator {
  async buildConcreteFeatures(
    text: string,
    metadata: CompiledOnnxMetadata,
  ): Promise<{ tokens: string[]; rawFeaturesByToken: string[][]; featureColumnsByToken: string[][]; origins: SequenceItemOrigin[] }> {
    const tokens = Array.from(text.matchAll(TOKEN_RE), (match) => match[0]).filter(Boolean);
    const rows = tokens.map((token, index) => buildRow(token, index, tokens.length));
    return {
      tokens,
      rawFeaturesByToken: rows.map((_, index) => expandUnaryTemplates(rows, index, metadata.templates)),
      featureColumnsByToken: rows,
      origins: rows.map((_row, index) => ({ pageIndex: 0, blockIndex: 0, lineIndex: 0, columnIndex: 0, bbox: undefined, tokenIndex: index } as SequenceItemOrigin & { tokenIndex?: number })),
    };
  }
}

function buildRow(token: string, position: number, total: number): string[] {
  return [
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
    allCaps(token) ? "ALLCAPS" : initCap(token) ? "INITCAP" : "NOCAPS",
    /^\d+$/.test(token) ? "ALLDIGIT" : /\d/.test(token) ? "CONTAINDIGIT" : "NODIGIT",
    token.length === 1 ? "1" : "0",
    knownLocation(token) ? "1" : "0",
    /\b(19|20)\d{2}\b/.test(token) ? "1" : "0",
    /\b(?:https?:\/\/|www\.)/i.test(token) ? "1" : "0",
    countryCode(token) ? "1" : "0",
    kindCode(token) ? "1" : "0",
    punct(token),
    String(linearScale(position, total, 12)),
  ];
}

function expandUnaryTemplates(rows: string[][], index: number, templates: CompiledOnnxMetadata["templates"]): string[] {
  return templates.map((template) => `${template.key}:${(template.raw.split(":", 2)[1] ?? "").split("/").map((part) => {
    const match = /%x\[(-?\d+),(\d+)\]/.exec(part);
    if (!match) {
      throw new Error(`Unsupported template segment: ${part}`);
    }
    const rowIndex = index + Number(match[1]);
    const col = Number(match[2]);
    if (rowIndex < 0) return `_x${rowIndex}`;
    if (rowIndex >= rows.length) return `_x+${rowIndex - rows.length + 1}`;
    return rows[rowIndex][col] ?? "_x";
  }).join("/")}`);
}

function prefix(token: string, length: number): string { return token.slice(0, Math.min(token.length, length)); }
function suffix(token: string, length: number): string { return token.slice(Math.max(0, token.length - length)); }
function allCaps(token: string): boolean { return /^[A-Z]+$/.test(token); }
function initCap(token: string): boolean { return /^[A-Z]/.test(token); }
function punct(token: string): string {
  if (token === "(" || token === "[") return "OPENBRACKET";
  if (token === ")" || token === "]") return "ENDBRACKET";
  if (token === ".") return "DOT";
  if (token === ",") return "COMMA";
  if (token === "-") return "HYPHEN";
  if (token === `"` || token === "'" || token === "`") return "QUOTE";
  return /[^\w\s]/.test(token) ? "PUNCT" : "NOPUNCT";
}
function knownLocation(token: string): boolean { return /^(us|usa|ep|wo|jp|kr|cn|de|fr|gb|eu)$/i.test(token); }
function countryCode(token: string): boolean { return /^(US|EP|WO|JP|KR|CN|DE|FR|GB|EU)$/i.test(token); }
function kindCode(token: string): boolean { return /^[A-H]\d?$/.test(token); }
function linearScale(position: number, total: number, bins: number): number {
  if (total <= 1) return 0;
  return Math.max(0, Math.min(bins - 1, Math.floor((position / Math.max(total - 1, 1)) * bins)));
}
