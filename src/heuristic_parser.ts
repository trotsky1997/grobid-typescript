import { ParsedPdfSections } from "./types.js";

export function parsePdfHeuristically(rawText: string, start = -1, end = -1): ParsedPdfSections {
  const lines = applyPageRangeHeuristic(normalizePlainLines(rawText), start, end);
  const title = detectTitle(lines);
  const authors = detectAuthors(lines, title);
  const abstractText = detectAbstract(lines);
  const { body, references } = splitBodyAndReferences(lines);

  return {
    title,
    authors,
    affiliations: [],
    emails: [],
    abstractText,
    body,
    references,
    rawText,
  };
}

function normalizePlainLines(rawText: string): string[] {
  return rawText
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

function applyPageRangeHeuristic(lines: string[], start: number, end: number): string[] {
  if (start === -1 && end === -1) {
    return lines;
  }

  const markers = lines
    .map((line, idx) => ({ line, idx }))
    .filter(({ line }) => /^\d{1,4}$/.test(line));

  if (markers.length < 2) {
    return lines;
  }

  const startPage = start > 0 ? start : Number(markers[0].line);
  const endPage = end > 0 ? end : Number(markers[markers.length - 1].line);

  let from = 0;
  let to = lines.length;
  for (const marker of markers) {
    const page = Number(marker.line);
    if (page === startPage) {
      from = marker.idx;
      break;
    }
  }
  for (const marker of markers) {
    const page = Number(marker.line);
    if (page === endPage) {
      to = marker.idx + 1;
    }
  }

  if (from >= to) {
    return lines;
  }
  return lines.slice(from, to);
}

function detectTitle(lines: string[]): string {
  for (const line of lines.slice(0, 30)) {
    if (line.length < 15) {
      continue;
    }
    if (/^(abstract|keywords|introduction)$/i.test(line)) {
      continue;
    }
    if (/^arxiv|doi\b/i.test(line)) {
      continue;
    }
    return line;
  }
  return lines[0] ?? "Untitled";
}

function detectAuthors(lines: string[], title: string): string[] {
  const titleIndex = Math.max(0, lines.findIndex((line) => line === title));
  const window = lines.slice(titleIndex + 1, Math.min(lines.length, titleIndex + 8));

  for (const line of window) {
    if (/^(abstract|keywords|introduction)$/i.test(line)) {
      break;
    }
    if (line.length > 180 || /@|university|institute|laboratory|department/i.test(line)) {
      continue;
    }
    if (/[,;]| and /i.test(line)) {
      const parts = line
        .split(/,|;|\band\b/i)
        .map((value) => value.trim())
        .filter((value) => /^[\p{L}.\-\s']+$/u.test(value) && value.length > 2);
      if (parts.length > 0) {
        return parts;
      }
    }
  }

  return [];
}

function detectAbstract(lines: string[]): string | undefined {
  const idx = lines.findIndex((line) => /^abstract\b/i.test(line));
  if (idx === -1) {
    return undefined;
  }

  const out: string[] = [];
  for (const line of lines.slice(idx + 1)) {
    if (/^(keywords?|1\.?\s+introduction|introduction)$/i.test(line)) {
      break;
    }
    out.push(line);
    if (out.join(" ").length > 2400) {
      break;
    }
  }
  return out.length > 0 ? out.join(" ") : undefined;
}

function splitBodyAndReferences(lines: string[]): { body: string; references: string[] } {
  const refIdx = lines.findIndex((line) => /^(references|bibliography)$/i.test(line));
  if (refIdx === -1) {
    return { body: lines.join("\n"), references: [] };
  }

  const body = lines.slice(0, refIdx).join("\n");
  const refLines = trimReferenceTail(lines.slice(refIdx + 1));
  const references = splitReferenceItems(refLines);
  return { body, references };
}

function splitReferenceItems(lines: string[]): string[] {
  const items: string[] = [];
  let current: string[] = [];
  const flush = () => {
    if (current.length > 0) {
      items.push(current.join(" ").trim());
      current = [];
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flush();
      continue;
    }
    if (/^(?:\[\d+\]|\d+\.\s|\d+\s)/.test(line) && current.length > 0) {
      flush();
    }
    current.push(line);
  }
  flush();
  return items;
}

function trimReferenceTail(lines: string[]): string[] {
  const stopIndex = lines.findIndex((line) =>
    /^(appendix|supplementary material|supplementary materials|acknowledg?ments?|author biographies?)$/i.test(line.trim()),
  );
  return stopIndex === -1 ? lines : lines.slice(0, stopIndex);
}
