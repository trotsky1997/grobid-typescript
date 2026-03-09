import { ParsedCitation } from "./types.js";

const URL_RE = /((https?|ftp)\s{0,2}:\s{0,2}\/\/\s{0,2}[-A-Z0-9+&@#/%?=~_()|!:.;]*[-A-Z0-9+&@#/%=~_()])|(www\.[^\s]+)/i;

export function normalizeFieldText(value: string | undefined, prefixes: RegExp[] = []): string | undefined {
  if (!value) return undefined;
  let cleaned = dehyphenizeInline(value).replace(/\s+/g, " ").trim();
  for (const prefix of prefixes) cleaned = cleaned.replace(prefix, "");
  cleaned = cleaned.replace(/^[,;:.\-]+/, "").replace(/[;,]+$/, "").replace(/\s+/g, " ").trim();
  return cleaned || undefined;
}

export function preferLongestInformative(...values: Array<string | undefined>): string | undefined {
  return values
    .map((value) => normalizeFieldText(value))
    .filter((value): value is string => Boolean(value))
    .sort((left, right) => right.length - left.length)[0];
}

export function dehyphenizeInline(value: string): string {
  return value.replace(/([A-Za-z])-\s+([a-z])/g, "$1$2").replace(/\u00ad/g, "");
}

export function isShorterDuplicateFragment(value: string | undefined, reference: string | undefined): boolean {
  if (!value || !reference) return false;
  const normalizedValue = simplifyComparable(value);
  const normalizedReference = simplifyComparable(reference);
  return normalizedValue.length > 0 && normalizedValue.length < normalizedReference.length && normalizedReference.includes(normalizedValue);
}

export function simplifyComparable(value: string): string {
  return value.toLowerCase().replace(/[\s\p{P}]+/gu, " ").trim();
}

export function looksLikeJournalTitle(value: string | undefined): boolean {
  return Boolean(value && /\b(journal|transactions|letters|review|reviews|magazine)\b/i.test(value));
}

export function looksLikeProceedingsTitle(value: string | undefined): boolean {
  return Boolean(value && /\b(proceedings|conference|symposium|workshop)\b/i.test(value));
}

export function looksLikePersonList(value: string | undefined): boolean {
  if (!value) return false;
  const normalized = value.replace(/\s+/g, " ").trim();
  if (normalized.length < 8 || normalized.length > 320) return false;
  const matches = normalized.match(/\b[A-Z][A-Za-z'`.-]+\s+[A-Z][A-Za-z'`.-]+\b/g) ?? [];
  return (matches.length >= 2 || looksLikeDenseContributorText(normalized)) && !looksLikeJournalTitle(normalized) && !looksLikeProceedingsTitle(normalized);
}

export function looksLikeDenseContributorText(value: string): boolean {
  const commaCount = (value.match(/,/g) ?? []).length;
  const andCount = (value.match(/\band\b/gi) ?? []).length;
  return commaCount >= 4 || (commaCount >= 2 && andCount >= 1);
}

export function normalizePages(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const cleaned = value.replace(/^pages?\s*[:\-]?\s*/i, "").replace(/\s+/g, " ").trim();
  return cleaned || undefined;
}

export function normalizeNumericField(value: string | undefined, kind: "volume" | "issue"): string | undefined {
  if (!value) return undefined;
  const cleaned = value.replace(new RegExp(`^${kind}\\s*[:\\-]?\\s*`, "i"), "").replace(/\s+/g, " ").trim();
  return cleaned || undefined;
}

export function normalizeLocationText(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const cleaned = value
    .replace(/^location\s*[:\-]?\s*/i, "")
    .replace(/^address\s*[:\-]?\s*/i, "")
    .replace(/\s*;\s*/g, "; ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || undefined;
}

export function collapseCitationNotes(value: string | undefined, citation: ParsedCitation): string | undefined {
  if (!value) return undefined;
  const cleaned = normalizeFieldText(value);
  if (!cleaned) return undefined;
  const normalized = simplifyComparable(cleaned);
  const collisions = [citation.title, citation.journal, citation.booktitle, citation.publisher, citation.location, citation.event]
    .filter(Boolean)
    .map((item) => simplifyComparable(item!));
  if (collisions.includes(normalized)) return undefined;
  return cleaned;
}

export function stripLeadingContributorListFromTitle(value: string | undefined, authors: string[], editors: string[]): string | undefined {
  if (!value) return undefined;
  let cleaned = value.replace(/\s+/g, " ").trim();
  const sentenceBoundary = cleaned.indexOf(". ");
  if (sentenceBoundary > 10) {
    const prefix = cleaned.slice(0, sentenceBoundary);
    const suffix = cleaned.slice(sentenceBoundary + 2).trim();
    if (suffix && looksLikeContributorPrefix(prefix, authors, editors)) cleaned = suffix;
  }
  if ((authors.length + editors.length) === 0) {
    const fallbackBoundary = cleaned.indexOf(". ");
    if (fallbackBoundary > 10) {
      const prefix = cleaned.slice(0, fallbackBoundary);
      const suffix = cleaned.slice(fallbackBoundary + 2).trim();
      if (suffix && looksLikeBareContributorPrefix(prefix)) cleaned = suffix;
    }
  }
  return normalizeFieldText(cleaned);
}

export function looksLikeContributorPrefix(prefix: string, authors: string[], editors: string[]): boolean {
  const compact = prefix.replace(/\s+/g, " ").trim();
  if (!compact) return false;
  const names = [...authors, ...editors].map((name) => normalizePersonName(name)).filter(Boolean);
  const prefixNorm = normalizePersonName(compact);
  const surnameHits = names.filter((name) => {
    const surname = name.split(" ").filter(Boolean).slice(-1)[0];
    return Boolean(surname && prefixNorm.includes(surname));
  }).length;
  if (surnameHits >= 1 && (/,/.test(compact) || /\band\b/i.test(compact))) return true;
  const personLikeMatches = compact.match(/\b[\p{Lu}][\p{L}'`.-]+\s+[\p{Lu}][\p{L}'`.-]+\b/gu) ?? [];
  if (personLikeMatches.length >= 2 && !looksLikeJournalTitle(compact) && !looksLikeProceedingsTitle(compact)) return true;
  const capitalWords = compact.match(/\b[\p{Lu}][\p{L}'`.-]+\b/gu) ?? [];
  return capitalWords.length >= 4 && /\band\b/i.test(compact);
}

export function looksLikeBareContributorPrefix(prefix: string): boolean {
  const compact = prefix.replace(/\s+/g, " ").trim();
  if (!compact || looksLikeJournalTitle(compact) || looksLikeProceedingsTitle(compact)) return false;
  const personLikeMatches = compact.match(/\b[\p{Lu}][\p{L}'`.-]+\s+[\p{Lu}][\p{L}'`.-]+\b/gu) ?? [];
  if (personLikeMatches.length >= 2) return true;
  const capitalWords = compact.match(/\b[\p{Lu}][\p{L}'`.-]+\b/gu) ?? [];
  return capitalWords.length >= 5 && /,/.test(compact);
}

export function normalizePersonName(value: string): string {
  return dehyphenizeInline(value).toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
}

export function extractLeadingSentence(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const compact = value.replace(/\s+/g, " ").trim().replace(/^\[?\s*\d+\s*\]?\s*[.)]?\s*/, "");
  const sentence = compact.split(/\s+\.\s+/)[0]?.trim();
  return normalizeFieldText(sentence);
}

export function stripTrailingCitationContext(value: string | undefined): string | undefined {
  if (!value) return undefined;
  let cleaned = value;
  cleaned = cleaned.replace(/\b(?:CoRR|arXiv)\b\s*(?:abs)?\s*\/?\s*\d{4}\.\d{4,5}(?:v\d+)?/gi, " ");
  cleaned = cleaned.replace(/\b(?:CoRR|arXiv)\b[\s/:.-]*(?:abs)?[\s/:.-]*$/gi, " ");
  cleaned = cleaned.replace(/\bAccessed\b.*$/i, " ");
  cleaned = cleaned.replace(/\bhttps?\s*:\s*\/\s*\/\S+$/i, " ");
  cleaned = cleaned.replace(/\bwww\.\S+$/i, " ");
  cleaned = cleaned.replace(/\s+/g, " ").replace(/[;,:\-]+$/g, "").trim();
  return cleaned || undefined;
}

export function trimDanglingUrlSlug(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const cleaned = value
    .replace(/\s+[a-z]{1,4}(?:\s+[a-z0-9]{1,4}){0,3}\s*$/i, (tail) => {
      const compact = tail.replace(/\s+/g, "");
      return compact.length <= 10 ? "" : tail;
    })
    .replace(/[;,:\-]+$/g, "")
    .trim();
  return cleaned || undefined;
}

export function deriveMeetingFromBooktitle(value: string): string | undefined {
  let cleaned = value
    .replace(/\bproceedings of (the )?/i, "")
    .replace(/\binternational\b/i, "International")
    .replace(/\s+/g, " ")
    .trim();
  cleaned = cleaned.replace(/^[,:;\-]+|[,:;\-]+$/g, "").trim();
  return cleaned || undefined;
}

export function extractFirst(text: string, pattern: RegExp, group = 0): string | undefined {
  const m = pattern.exec(text);
  return m ? (m[group] ?? m[0]) : undefined;
}

export function stripIdentifierFromTitle(value: string, pattern: RegExp): string | undefined {
  const cleaned = value.replace(pattern, "").replace(/[;,.\s]+$/g, "").trim();
  return cleaned || undefined;
}

export function dedupe(values: string[]): string[] {
  return Array.from(new Set(values.map((v) => v.trim()).filter(Boolean)));
}

export function stripUrlArtifactsFromTitle(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const cleaned = value
    .replace(/https?\s*:\s*\/\s*\/\S+/gi, " ")
    .replace(/\bwww\.\S+/gi, " ")
    .replace(/\b[a-z0-9]{1,4}(?:\s+[a-z0-9]{1,4}){1,4}\b$/i, (tail) => {
      const compact = tail.replace(/\s+/g, "");
      return compact.length <= 12 ? "" : tail;
    })
    .replace(/\s+/g, " ")
    .replace(/[;,:\-]+$/g, "")
    .trim();
  return cleaned || undefined;
}

export function sameFold(left: string | undefined, right: string | undefined): boolean {
  if (!left || !right) return false;
  const normalize = (value: string) => value.toLowerCase().replace(/[\s\p{P}]+/gu, "");
  return normalize(left) === normalize(right);
}

export function countContributorSurnameHits(value: string | undefined, authors: string[], editors: string[]): number {
  if (!value) return 0;
  const normalized = normalizePersonName(value);
  if (!normalized) return 0;
  const surnames = [...authors, ...editors]
    .map((name) => normalizePersonName(name))
    .filter(Boolean)
    .map((name) => name.split(" ").filter(Boolean).slice(-1)[0])
    .filter(Boolean);
  let hits = 0;
  for (const surname of surnames) {
    if (surname && normalized.includes(surname)) hits += 1;
  }
  return hits;
}

export function cleanupRecoveredTitle(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const cleaned = stripTrailingCitationContext(
    normalizeFieldText(
      value
        .replace(/^\[?\s*\d+\s*\]?\s*[.)]?\s*/g, "")
        .replace(/\b(?:corr|arxiv)\b.*$/i, " ")
        .replace(/\bhttps?\s*:\s*\/\s*\/\S+$/i, " ")
        .replace(/\bwww\.\S+$/i, " "),
    ),
  );
  if (!cleaned || cleaned.length < 8) return undefined;
  if (looksLikePersonList(cleaned) || looksLikeIdentifierText(cleaned)) return undefined;
  return cleaned;
}

export function looksLikeIdentifierText(value: string | undefined): boolean {
  if (!value) return false;
  return /\b(?:doi|arxiv|pmid|pmcid|issn|isbn)\b/i.test(value) || URL_RE.test(value);
}
