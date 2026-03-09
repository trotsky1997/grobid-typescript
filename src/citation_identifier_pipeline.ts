import { ParsedCitation } from "./types.js";

const DOI_RE = /(10\.\d{4,5}\/[\S]+[^;,.\s])/i;
const ARXIV_RE = /(arXiv\s?(?:\.org)?\s?:\s?\d{4}\s?\.\s?\d{4,5}(?:v\d+)?)/i;
const PMID_RE = /(?:PMID|Pub(?:\s)?Med(?:\s)?(?:ID)?)\s*:?\s*(\d{1,8})/i;
const PMCID_RE = /(?:PMC(?:ID)?|Pub(?:\s)?Med(?:\s)?(?:Central)?(?:\s)?(?:ID)?)\s*:?\s*(\d{1,9})/i;
const ISSN_RE = /\b\d{4}-\d{3}[\dX]\b/i;
const ISBN_RE = /\b(?:97[89][-\s]?)?\d[\d-\s]{8,16}[\dX]\b/i;

export function normalizeIdentifiers(citation: ParsedCitation): ParsedCitation {
  const normalized: ParsedCitation = { ...citation };
  let pubnum = citation.pubnum?.trim();
  if (pubnum && !normalized.doi) {
    const compact = pubnum.replace(/\s+/g, "");
    if (DOI_RE.test(pubnum) || DOI_RE.test(compact)) {
      normalized.doi = compact;
      pubnum = undefined;
    }
  }
  if (pubnum && !normalized.arxiv) {
    const arxiv = normalizeArxivId(extractFirst(pubnum, ARXIV_RE));
    if (arxiv) {
      normalized.arxiv = arxiv;
      pubnum = undefined;
    }
  }
  if (pubnum && !normalized.pmid) {
    const pmid = extractFirst(pubnum, PMID_RE, 1);
    if (pmid) {
      normalized.pmid = pmid;
      pubnum = undefined;
    }
  }
  if (pubnum && !normalized.pmcid) {
    const pmcid = normalizePmcid(extractFirst(pubnum, PMCID_RE, 1));
    if (pmcid) {
      normalized.pmcid = pmcid;
      pubnum = undefined;
    }
  }
  if (pubnum && !normalized.issn && /issn/i.test(pubnum)) {
    const cleaned = normalizeIssn(pubnum.replace(/issn/gi, "").replace(/[^\dX-]/gi, ""));
    if (cleaned) {
      normalized.issn = cleaned;
      pubnum = undefined;
    }
  }
  if (pubnum && !normalized.isbn && /isbn/i.test(pubnum)) {
    const cleaned = normalizeIsbn(pubnum.replace(/isbn/gi, ""));
    if (cleaned) {
      normalized.isbn = cleaned;
      pubnum = undefined;
    }
  }
  normalized.pubnum = pubnum?.trim() || undefined;
  normalized.doi = normalizeDoi(normalized.doi);
  normalized.arxiv = normalizeArxivId(normalized.arxiv);
  normalized.pmcid = normalizePmcid(normalized.pmcid);
  normalized.issn = normalizeIssn(normalized.issn);
  normalized.isbn = normalizeIsbn(normalized.isbn);
  return normalized;
}

export function looksLikeIdentifierText(value: string | undefined): boolean {
  if (!value) return false;
  return DOI_RE.test(value) || ARXIV_RE.test(value) || PMID_RE.test(value) || PMCID_RE.test(value) || ISSN_RE.test(value) || ISBN_RE.test(value);
}

export function stripIdentifierFromVenueFields(value: string | undefined): string | undefined {
  if (!value) return undefined;
  let cleaned = value;
  cleaned = stripIdentifierFromTitle(cleaned, DOI_RE) ?? "";
  cleaned = stripIdentifierFromTitle(cleaned, ARXIV_RE) ?? cleaned;
  cleaned = cleaned.replace(/\b(?:PMID|PMCID|PMC|ISSN|ISBN)\s*:?\s*[\w.-]+\b/gi, " ");
  cleaned = cleaned.replace(/\s+/g, " ").replace(/[;,:\-]+$/g, "").trim();
  return cleaned || undefined;
}

export function normalizeDoi(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const match = /(10\.\d{4,9}\/\S+)/i.exec(value.replace(/\s+/g, ""));
  return match ? match[1].replace(/[>),.;]+$/, "") : value.trim();
}

export function normalizeArxivId(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const compact = value.replace(/\s+/g, "");
  const match = /(arXiv(?::|\.org\/abs\/)?)(\d{4}\.\d{4,5}(?:v\d+)?)/i.exec(compact);
  if (match) return match[2];
  const bare = /\b(\d{4}\.\d{4,5}(?:v\d+)?)\b/.exec(compact);
  return bare ? bare[1] : value.trim();
}

export function normalizePmcid(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const digits = value.replace(/[^\d]/g, "");
  return digits ? `PMC${digits}` : undefined;
}

export function normalizeIssn(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const compact = value.replace(/issn/gi, "").replace(/[^\dX]/gi, "").toUpperCase();
  if (compact.length !== 8) return undefined;
  return `${compact.slice(0, 4)}-${compact.slice(4)}`;
}

export function normalizeIsbn(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const compact = value.replace(/isbn/gi, "").replace(/[^\dX]/gi, "").toUpperCase();
  if (compact.length === 10 || compact.length === 13) return compact;
  return undefined;
}

export function promoteIdentifiersFromTextFields(
  citation: ParsedCitation,
  helpers: { normalizeFieldText: (value: string | undefined, prefixes?: RegExp[]) => string | undefined },
): ParsedCitation {
  const next: ParsedCitation = { ...citation };
  const fields: Array<keyof ParsedCitation> = ["title", "journal", "booktitle", "series", "event", "note"];
  for (const field of fields) {
    const value = typeof next[field] === "string" ? (next[field] as string | undefined) : undefined;
    if (!value) continue;
    if (!next.doi) {
      const doi = extractFirst(value, DOI_RE);
      if (doi) {
        next.doi = normalizeDoi(doi);
        next[field] = stripIdentifierFromTitle(value, DOI_RE) as never;
      }
    }
    const currentValue = typeof next[field] === "string" ? (next[field] as string | undefined) : undefined;
    if (currentValue && !next.arxiv) {
      const arxiv = normalizeArxivId(extractFirst(currentValue, ARXIV_RE));
      if (arxiv) {
        next.arxiv = arxiv;
        next[field] = stripIdentifierFromTitle(currentValue, ARXIV_RE) as never;
      }
    }
    const nextValue = typeof next[field] === "string" ? (next[field] as string | undefined) : undefined;
    if (nextValue && !next.pmid) {
      const pmid = extractFirst(nextValue, PMID_RE, 1);
      if (pmid) {
        next.pmid = pmid;
        next[field] = helpers.normalizeFieldText(nextValue.replace(PMID_RE, " ")) as never;
      }
    }
    const finalValue = typeof next[field] === "string" ? (next[field] as string | undefined) : undefined;
    if (finalValue && !next.pmcid) {
      const pmcid = normalizePmcid(extractFirst(finalValue, PMCID_RE, 1));
      if (pmcid) {
        next.pmcid = pmcid;
        next[field] = helpers.normalizeFieldText(finalValue.replace(PMCID_RE, " ")) as never;
      }
    }
  }
  if (next.pubnum) {
    const reparsed = normalizeIdentifiers({ ...next });
    next.pubnum = reparsed.pubnum;
    next.doi = reparsed.doi;
    next.arxiv = reparsed.arxiv;
    next.pmid = reparsed.pmid;
    next.pmcid = reparsed.pmcid;
    next.issn = reparsed.issn;
    next.isbn = reparsed.isbn;
  }
  return next;
}

function extractFirst(text: string, pattern: RegExp, group = 0): string | undefined {
  const m = pattern.exec(text);
  return m ? (m[group] ?? m[0]) : undefined;
}

function stripIdentifierFromTitle(value: string, pattern: RegExp): string | undefined {
  const cleaned = value.replace(pattern, "").replace(/[;,.\s]+$/g, "").trim();
  return cleaned || undefined;
}
