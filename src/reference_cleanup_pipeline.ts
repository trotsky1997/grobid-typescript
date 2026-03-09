export function splitReferenceItems(lines: string[]): string[] {
  const sanitizedLines = lines.map((line) => line.trim()).filter((line) => line.length > 0).filter((line) => !/^\d{1,3}$/.test(line));
  const refs: string[] = [];
  let current = "";
  for (const line of sanitizedLines) {
    const startsNew = /^\[?\d+\]?([.)])?\s+/.test(line) || /^\([A-Z][^)]*\)\s+/.test(line) || (/^[A-Z][A-Za-z'`.-]+(?:,\s+[A-Z][A-Za-z'`.-]+)?\./.test(line) && /\b(19|20)\d{2}\b/.test(line)) || looksLikeReferenceStartLine(line, current);
    if (startsNew && current) {
      refs.push(current.trim());
      current = line.replace(/^\[?\d+\]?([.)])?\s+/, "");
      continue;
    }
    current = current ? `${current} ${line}` : line;
  }
  if (current.trim()) refs.push(current.trim());
  return refs;
}

export function cleanReferenceItems(items: string[]): string[] {
  const cleaned: string[] = [];
  const seen = new Set<string>();
  for (const raw of items) {
    const item = raw.replace(/\s+/g, " ").trim();
    if (!item || shouldDropReferenceItem(item)) continue;
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(item);
  }
  return cleaned;
}

export function reconcileReferenceItems(items: string[], sourceText: string): string[] {
  const expandedItems = items.flatMap((item) => splitMergedReferenceText(item));
  const cleaned = cleanReferenceItems(expandedItems);
  if (cleaned.length >= 2 && cleaned.some((item) => item.length < 1200)) return cleaned;
  const exploded = cleanReferenceItems(splitMergedReferenceText(sourceText));
  return exploded.length > cleaned.length ? exploded : cleaned;
}

export function trimReferenceTail(lines: string[]): string[] {
  let startedReferenceLikeContent = false;
  const kept: string[] = [];
  for (const line of lines) {
    if (!startedReferenceLikeContent && looksLikeReferenceLead(line)) startedReferenceLikeContent = true;
    if (startedReferenceLikeContent && looksLikePostReferenceHeading(line)) break;
    kept.push(line);
  }
  return kept;
}

export function trimReferenceLead(lines: string[]): string[] {
  const firstLead = lines.findIndex(looksLikeReferenceLead);
  return firstLead === -1 ? lines : lines.slice(firstLead);
}

function looksLikeReferenceStartLine(line: string, current: string): boolean {
  if (!current) return false;
  if (!/^\[?\d+\]?([.)])?\s+/.test(line) && !/^[A-Z][A-Za-z'`.-]+(?:,\s+[A-Z][A-Za-z'`.-]+|\s+[A-Z][A-Za-z'`.-]+){1,}/.test(line)) return false;
  return /\b(19|20)\d{2}\b/.test(current) || /arxiv:|https?:\/\/|doi\b/i.test(current);
}

function shouldDropReferenceItem(item: string): boolean {
  const hasYear = /\b(19|20)\d{2}\b/.test(item);
  const hasUrl = /https?:\/\/|www\.|Accessed\s*:/i.test(item);
  const endsClosed = /[.)]\s*(\d+\s*)?$/.test(item);
  const suspiciousTail = /\b(for large|Benchmarking Thinking|Jiapeng|Open Robustness \d+ Benchmark)\s*$/i.test(item);
  const obviousProse = /\b(?:the table also highlights|pricing is normalized|for all reasoning models|according to the default configu|monitor their support for reasoning parameters|ratio column denotes|service price relative to the official provider|logprobs indicates whether the api can return)\b/i.test(item);
  const appendixLeak = /^\[?\s*\d+\s*\]?\s*[.)]?\s*(?:the table also highlights|for all reasoning models|pricing is normalized|monitor their support)/i.test(item);
  const personPairs = item.match(/\b[\p{Lu}][\p{L}'`.-]+\s+[\p{Lu}][\p{L}'`.-]+\b/gu) ?? [];
  const commaCount = (item.match(/,/g) ?? []).length;
  const numericTokenCount = item.split(/\s+/).filter((token) => /\d/.test(token)).length;
  const tokenCount = item.split(/\s+/).filter(Boolean).length;
  const numericRatio = tokenCount > 0 ? numericTokenCount / tokenCount : 0;
  const looksLikeAuthorList =
    personPairs.length >= 4 &&
    commaCount >= 3 &&
    !/[.?!:;]\s+[A-Z]/.test(item) &&
    !/\b(?:model|models|benchmark|report|memory|reasoning|services|technical|language|knowledge)\b/i.test(item);
  const looksLikeTableMetrics =
    numericRatio > 0.28 &&
    /\b(?:table\s*\d+|acc(?:uracy)?|f1|precision|recall|halu|factor|score|benchmark)\b/i.test(item);
  const looksLikeDateLeadGarbage =
    /^\[?\s*\d+\s*\]?\s*[.)]?\s*(?:juu|jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|\d{1,2}\s+[A-Za-z]{3}\s+(?:19|20)\d{2})\b/i.test(item);
  if (!hasYear && !hasUrl && item.length < 80) return true;
  if (!hasYear && !hasUrl && !endsClosed && item.length < 220) return true;
  if (!hasYear && suspiciousTail) return true;
  if (looksLikeAuthorList || looksLikeTableMetrics || looksLikeDateLeadGarbage) return true;
  return obviousProse || appendixLeak;
}

function splitMergedReferenceText(text: string): string[] {
  const normalized = text.replace(/\r/g, "\n").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
  if (!normalized) return [];
  const pieces = normalized.split(/(?=(?:\[\s*\d+\s*\]|\d+\.\s+|\[[^\]]+\]\s*[A-Z]|(?:19|20)\d{2}\s*\.\s*\[\s*\d+\s*\]|[A-Z][A-Za-z'`.-]+,\s+[A-Z][^.]{0,80}\b(?:19|20)\d{2}\b|(?:^|\s)50\s*\]\s*[A-Z]))/g).map((item) => item.trim()).filter(Boolean);
  return pieces.length > 1 ? pieces : [normalized];
}

function looksLikeReferenceLead(line: string): boolean {
  return /^\[?\d+\]?([.)])?\s+/.test(line) || /^[A-Z][A-Za-z'`.-]+,\s+[A-Z]/.test(line) || /\b(19|20)\d{2}\b/.test(line);
}

function looksLikePostReferenceHeading(line: string): boolean {
  return /^(appendix|supplementary materials?|supplementary|supporting information)$/i.test(line) || /^A\.\d+/.test(line) || /^A\s+[A-Z]/.test(line) || /^[A-Z]\.?\d*\s+[A-Z][A-Za-z].*/.test(line) || /^[A-Z][A-Za-z]+\s+Details$/.test(line) || /^Compliance Metadata\b/.test(line) || /^Summary and Provider Selection Rationale\b/.test(line);
}
