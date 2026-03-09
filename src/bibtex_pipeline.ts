import { ParsedPdfSections } from "./types.js";

export function detectYear(text: string): string | undefined {
  const match = text.match(/\b(19|20)\d{2}\b/);
  return match?.[0];
}

export function bibEscape(input: string): string {
  return input.replace(/[{}]/g, "");
}

export function toBibtex(parsed: ParsedPdfSections): string {
  const firstAuthor = parsed.authors[0] ?? "unknown";
  const surname = firstAuthor.split(/\s+/).slice(-1)[0]?.toLowerCase() ?? "unknown";
  const year = detectYear(parsed.rawText) ?? "n.d.";
  const key = `${surname}${year}`.replace(/[^a-z0-9]/gi, "");

  const fields = [
    `title = {${bibEscape(parsed.title || "Untitled")}}`,
    parsed.authors.length > 0 ? `author = {${bibEscape(parsed.authors.join(" and "))}}` : "",
    `year = {${bibEscape(year)}}`,
  ].filter(Boolean);

  return `@article{${key},\n  ${fields.join(",\n  ")}\n}`;
}

