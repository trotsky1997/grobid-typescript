export function normalizeWebPublicationDate(publicationDate: string | undefined, raw: string, web: string | undefined): string | undefined {
  if (!publicationDate || !/\baccessed\b/i.test(raw)) return publicationDate;
  const hasWebContext = Boolean(web) || /https?:\/\/|www\.|doi\.org|arxiv\.org/i.test(raw) || /https?\s*:\s*\/\s*\/|www\s*\./i.test(raw);
  if (!hasWebContext) return publicationDate;
  if (!/\b((?:19|20)\d{2})-(\d{2})-(\d{2})\b/.test(publicationDate) && !/\b((?:19|20)\d{2})\b/.test(publicationDate)) return publicationDate;
  const prefix = raw.split(/\baccessed\b/i)[0]?.replace(/\s+/g, " ").trim() ?? "";
  if (!prefix) return publicationDate;
  const isoDateMatch = Array.from(prefix.matchAll(/\b((?:19|20)\d{2})-(\d{2})-(\d{2})\b/g)).at(-1);
  if (isoDateMatch) return isoDateMatch[0];
  const yearMatch = Array.from(prefix.matchAll(/\b((?:19|20)\d{2})\b/g)).at(-1);
  return yearMatch ? yearMatch[1] : publicationDate;
}

export function normalizeContextualPublicationDate(publicationDate: string | undefined, raw: string): string | undefined {
  if (!publicationDate) return publicationDate;
  const compactDate = publicationDate.replace(/\s+/g, " ").trim();
  const rawCompact = raw.replace(/\s+/g, " ").trim();
  if (/^\d{4}$/.test(compactDate) && /\babs\s*\/\s*\d{4}\.\d{4,5}\b/i.test(rawCompact)) {
    const years = Array.from(rawCompact.matchAll(/\b((?:19|20)\d{2})\b/g), (match) => match[1]);
    const tailYear = years.at(-1);
    if (tailYear && tailYear !== compactDate) return tailYear;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(compactDate) && /\baccessed\b/i.test(rawCompact)) {
    const beforeAccessed = rawCompact.split(/\baccessed\b/i)[0] ?? rawCompact;
    const years = Array.from(beforeAccessed.matchAll(/\b((?:19|20)\d{2})\b/g), (match) => match[1]);
    return years.at(-1) ?? compactDate.slice(0, 4);
  }
  if (/\/\s*[A-Za-z0-9_.-]+/.test(compactDate) || /papers\.html/i.test(compactDate)) {
    const years = Array.from(rawCompact.matchAll(/\b((?:19|20)\d{2})\b/g), (match) => match[1]);
    return years.at(-1) ?? publicationDate;
  }
  return publicationDate;
}

export function inferTrailingPublicationYear(raw: string): number | undefined {
  const rawCompact = raw.replace(/\s+/g, " ").trim();
  if (/\baccessed\b/i.test(rawCompact) && /https?:\/\/|www\.|papers\.html/i.test(rawCompact)) {
    const beforeAccessed = rawCompact.split(/\baccessed\b/i)[0] ?? rawCompact;
    const years = Array.from(beforeAccessed.matchAll(/\b((?:19|20)\d{2})\b/g), (match) => Number(match[1]));
    return years.length > 0 ? years[years.length - 1] : undefined;
  }
  if (/\b(?:corr|arxiv)\b/i.test(rawCompact) || /\babs\s*\/\s*\d{4}\.\d{4,5}/i.test(rawCompact)) {
    const years = Array.from(rawCompact.matchAll(/\b((?:19|20)\d{2})\b/g), (match) => Number(match[1]));
    return years.length > 0 ? years[years.length - 1] : undefined;
  }
  return undefined;
}

export function normalizeDateText(value: string | undefined): string | undefined {
  if (!value) return undefined;
  let cleaned = value.replace(/^date\s*[:\-]?\s*/i, "").replace(/\s+/g, " ").trim();
  if (!cleaned) return undefined;
  cleaned = cleaned.replace(/\baccessed\b.*$/i, "").replace(/\s+/g, " ").trim();
  if (!cleaned) return undefined;
  if (/^(?:abs|arxiv)\s*\/?\s*\d{4}\.\d{4,5}(?:v\d+)?$/i.test(cleaned)) return undefined;
  if (/^\d{4}\.\d{4,5}(?:v\d+)?$/.test(cleaned)) return undefined;
  if (/^[A-Za-z]*\s*\/\s*\d{4}\.\d{4,5}(?:v\d+)?$/i.test(cleaned)) return undefined;
  if (/\b(?:corr|arxiv)\b/i.test(cleaned) || /\babs\s*\/\s*\d{4}\.\d{4,5}/i.test(cleaned) || /https?:\/\//i.test(cleaned)) {
    const year = cleaned.match(/\b((?:19|20)\d{2})\b/);
    return year ? year[1] : undefined;
  }
  if (/\baccessed\b/i.test(cleaned) && /\b((?:19|20)\d{2})\b/.test(cleaned)) {
    const years = Array.from(cleaned.matchAll(/\b((?:19|20)\d{2})\b/g), (match) => match[1]);
    return years[0] ?? undefined;
  }
  return cleaned || undefined;
}
