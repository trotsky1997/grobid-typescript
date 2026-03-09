import { CompiledOnnxMetadata } from "./types.js";

const TOKEN_RE = /[A-Za-z]+(?:[.'’-][A-Za-z]+)*|\d+(?:[.,]\d+)*|[^\s]/g;
const MONTHS = new Set([
  "january","february","march","april","may","june","july","august","september","october","november","december",
  "jan","feb","mar","apr","may","jun","jul","aug","sep","sept","oct","nov","dec",
  "1","01","2","02","3","03","4","04","5","05","6","06","7","07","8","08","9","09","10","11","12",
]);

export class DateFeatureGenerator {
  async buildConcreteFeatures(text: string, metadata: CompiledOnnxMetadata): Promise<{ tokens: string[]; rawFeaturesByToken: string[][]; featureColumnsByToken: string[][] }> {
    const rows = buildFeatureRows(text);
    return {
      tokens: rows.map((row) => row[0]),
      rawFeaturesByToken: rows.map((_, index, all) => expandUnaryTemplates(all, index, metadata.templates)),
      featureColumnsByToken: rows,
    };
  }
}

function buildFeatureRows(text: string): string[][] {
  const tokens = Array.from(text.matchAll(TOKEN_RE), (match) => match[0]).filter(Boolean);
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
    /\b[12]\d{3}\b/.test(token) ? "1" : "0",
    MONTHS.has(token.toLowerCase()) ? "1" : "0",
    punctType(token),
  ]);
}

function expandUnaryTemplates(rows: string[][], tokenIndex: number, templates: CompiledOnnxMetadata["templates"]): string[] {
  return templates.map((template) => {
    const body = template.raw.split(":", 2)[1] ?? "";
    const values = body.split("/").map((part) => {
      const match = /%x\[(-?\d+),(\d+)\]/.exec(part);
      if (!match) {
        throw new Error(`Unsupported template segment: ${part}`);
      }
      const rowIndex = tokenIndex + Number(match[1]);
      const col = Number(match[2]);
      if (rowIndex < 0) return `_x${rowIndex}`;
      if (rowIndex >= rows.length) return `_x+${rowIndex - rows.length + 1}`;
      return rows[rowIndex][col] ?? "_x";
    });
    return `${template.key}:${values.join("/")}`;
  });
}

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
