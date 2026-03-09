import { personsToAuthorStrings } from "./name_onnx.js";
import { ParsedAffiliation, ParsedPdfSections } from "./types.js";

export interface AffiliationRenderEntry {
  xmlId: string;
  affiliation: ParsedAffiliation;
}

export interface ResolvedAuthorEntry {
  name: string;
  refs: string[];
}

export interface ResolvedAuthorAffiliationGraph {
  authors: ResolvedAuthorEntry[];
  affiliationEntries: AffiliationRenderEntry[];
  linkedAffiliationIds: string[];
}

export function buildStructuredAffiliationEntries(
  affiliations: ParsedAffiliation[],
): AffiliationRenderEntry[] {
  return affiliations.map((affiliation, index) => ({
    xmlId: `aff${index}`,
    affiliation,
  }));
}

export function resolveAuthorAffiliationGraph(parsed: ParsedPdfSections): ResolvedAuthorAffiliationGraph {
  const affiliationEntries = buildStructuredAffiliationEntries(parsed.structuredAffiliations ?? []);
  const linkedAffiliationIds = new Set<string>();
  const structuredAuthors = parsed.structuredAuthors ?? [];

  if (structuredAuthors.length === 0) {
    const defaultRefs = affiliationEntries.length === 1 ? [affiliationEntries[0].xmlId] : [];
    defaultRefs.forEach((ref) => linkedAffiliationIds.add(ref));
    return {
      authors: parsed.authors.map((author) => ({ name: author, refs: defaultRefs })),
      affiliationEntries,
      linkedAffiliationIds: [...linkedAffiliationIds],
    };
  }

  const resolvedRefsByAuthor = structuredAuthors.map((author, authorIndex) =>
    resolveAuthorAffiliationRefs(author.markers, author.raw, affiliationEntries, authorIndex, structuredAuthors.length),
  );
  const pendingFallbackRefs = buildPendingAffiliationFallbacks(structuredAuthors, affiliationEntries, resolvedRefsByAuthor);
  const authors = structuredAuthors.map((author, authorIndex) => {
    const refs = (resolvedRefsByAuthor[authorIndex]?.length ? resolvedRefsByAuthor[authorIndex] : pendingFallbackRefs[authorIndex]) ?? [];
    refs.forEach((ref) => linkedAffiliationIds.add(ref));
    const name = personsToAuthorStrings([author])[0] ?? author.raw;
    return { name, refs };
  });

  return {
    authors,
    affiliationEntries,
    linkedAffiliationIds: [...linkedAffiliationIds],
  };
}

function buildPendingAffiliationFallbacks(
  authors: NonNullable<ParsedPdfSections["structuredAuthors"]>,
  affiliationEntries: AffiliationRenderEntry[],
  resolvedRefsByAuthor: string[][],
): string[][] {
  const unresolvedAuthors = authors
    .map((author, index) => ({
      index,
      refs: resolvedRefsByAuthor[index] ?? [],
      rawMarkers: extractAuthorMarkersFromRawName(author.raw),
      markers: expandMarkers(author.markers),
    }))
    .filter((item) => item.refs.length === 0)
    .map((item) => item.index);
  const alreadyResolved = new Set(resolvedRefsByAuthor.flat());
  const availableAffiliations = affiliationEntries
    .filter((entry) => {
      const markers = expandMarkers([entry.affiliation.marker]);
      return markers.length > 0 && !alreadyResolved.has(entry.xmlId);
    })
    .map((entry) => entry.xmlId);
  const unlinkedAffiliations = affiliationEntries
    .filter((entry) => !alreadyResolved.has(entry.xmlId))
    .map((entry) => entry.xmlId);
  const fallbacks: string[][] = [];
  if (unresolvedAuthors.length === 0) {
    return fallbacks;
  }
  if (availableAffiliations.length > 0) {
    const assignCount = Math.min(unresolvedAuthors.length, availableAffiliations.length);
    for (let i = 0; i < assignCount; i += 1) {
      fallbacks[unresolvedAuthors[i]] = [availableAffiliations[i]];
    }
  }
  const assigned = new Set(fallbacks.flat());
  const remainingAuthors = unresolvedAuthors.filter((index) => !(fallbacks[index]?.length));
  const remainingAffiliations = unlinkedAffiliations.filter((xmlId) => !assigned.has(xmlId));
  if (remainingAuthors.length === remainingAffiliations.length) {
    for (let i = 0; i < remainingAuthors.length; i += 1) {
      fallbacks[remainingAuthors[i]] = [remainingAffiliations[i]];
    }
    return fallbacks;
  }
  if (remainingAuthors.length === 1 && remainingAffiliations.length === 1) {
    fallbacks[remainingAuthors[0]] = [remainingAffiliations[0]];
    return fallbacks;
  }
  for (const authorIndex of remainingAuthors) {
    const hintedAffiliation = findAffiliationHintForAuthor(authors[authorIndex]?.raw, affiliationEntries, remainingAffiliations);
    if (hintedAffiliation) {
      fallbacks[authorIndex] = [hintedAffiliation];
      assigned.add(hintedAffiliation);
    }
  }
  const trulyRemainingAffiliations = remainingAffiliations.filter((xmlId) => !assigned.has(xmlId));
  const stillUnresolved = remainingAuthors.filter((index) => !(fallbacks[index]?.length));
  if (stillUnresolved.length === trulyRemainingAffiliations.length) {
    for (let i = 0; i < stillUnresolved.length; i += 1) {
      fallbacks[stillUnresolved[i]] = [trulyRemainingAffiliations[i]];
    }
  }
  return fallbacks;
}

function findAffiliationHintForAuthor(
  rawAuthor: string | undefined,
  affiliationEntries: AffiliationRenderEntry[],
  allowedIds: string[],
): string | undefined {
  const authorHint = normalizeAuthorAffiliationHint(rawAuthor);
  if (!authorHint) {
    return undefined;
  }
  const matched = affiliationEntries.find(
    (entry) => allowedIds.includes(entry.xmlId) && affiliationLooksRelatedToAuthor(entry.affiliation, authorHint),
  );
  return matched?.xmlId;
}

function resolveAuthorAffiliationRefs(
  authorMarkers: string[],
  rawAuthor: string | undefined,
  affiliationEntries: AffiliationRenderEntry[],
  authorIndex: number,
  authorCount: number,
): string[] {
  const markers = expandMarkers(authorMarkers);
  const rawMarkers = markers.length === 0 ? extractAuthorMarkersFromRawName(rawAuthor) : [];
  const effectiveMarkers = markers.length > 0 ? markers : rawMarkers;
  if (effectiveMarkers.length === 0) {
    if (affiliationEntries.length === 1) {
      return [affiliationEntries[0].xmlId];
    }
    const markerlessAffiliations = affiliationEntries.filter((entry) => expandMarkers([entry.affiliation.marker]).length === 0);
    if (markerlessAffiliations.length === affiliationEntries.length) {
      const authorHint = normalizeAuthorAffiliationHint(rawAuthor);
      if (authorHint) {
        const hinted = markerlessAffiliations.find((entry) => affiliationLooksRelatedToAuthor(entry.affiliation, authorHint));
        if (hinted) {
          return [hinted.xmlId];
        }
      }
      if (affiliationEntries.length === authorCount && affiliationEntries[authorIndex]) {
        return [affiliationEntries[authorIndex].xmlId];
      }
      if (authorCount > 1 && affiliationEntries.length > 1) {
        const slot = Math.min(
          affiliationEntries.length - 1,
          Math.floor((authorIndex * affiliationEntries.length) / authorCount),
        );
        return affiliationEntries[slot] ? [affiliationEntries[slot].xmlId] : [];
      }
    }
    return [];
  }
  const refs: string[] = [];
  for (const entry of affiliationEntries) {
    const affiliationMarkers = expandMarkers([entry.affiliation.marker]);
    if (affiliationMarkers.length === 0) {
      continue;
    }
    if (affiliationMarkers.some((marker) => effectiveMarkers.includes(marker))) {
      refs.push(entry.xmlId);
    }
  }
  if (effectiveMarkers.includes("1")) {
    const firstMarkerless = affiliationEntries.find((entry) => expandMarkers([entry.affiliation.marker]).length === 0);
    if (firstMarkerless && !refs.includes(firstMarkerless.xmlId)) {
      refs.unshift(firstMarkerless.xmlId);
    }
  }
  if (refs.length === 0 && affiliationEntries.length === 1) {
    return [affiliationEntries[0].xmlId];
  }
  if (refs.length === 0 && affiliationEntries.length === authorCount && affiliationEntries[authorIndex]) {
    return [affiliationEntries[authorIndex].xmlId];
  }
  return refs;
}

function normalizeAuthorAffiliationHint(rawAuthor: string | undefined): string {
  if (!rawAuthor) {
    return "";
  }
  return rawAuthor
    .replace(/\d+(?:,\d+)*/g, " ")
    .replace(/[†‡*]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function affiliationLooksRelatedToAuthor(affiliation: ParsedAffiliation, authorHint: string): boolean {
  if (!authorHint) {
    return false;
  }
  const bag = [
    ...affiliation.institutions,
    ...affiliation.departments,
    ...affiliation.laboratories,
    affiliation.addrLine,
    affiliation.settlement,
    affiliation.region,
    affiliation.country,
    affiliation.raw,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  if (!bag) {
    return false;
  }
  const surname = authorHint.split(/\s+/).filter(Boolean).slice(-1)[0];
  return Boolean(surname && bag.includes(surname));
}

function extractAuthorMarkersFromRawName(rawAuthor: string | undefined): string[] {
  if (!rawAuthor) {
    return [];
  }
  const normalized = rawAuthor.replace(/\s+/g, " ").trim();
  if (!normalized) {
    return [];
  }
  const trailing = normalized.match(/(?:[*†‡]+|\d+(?:\s*[,;]\s*\d+)*)\s*$/);
  if (!trailing) {
    return [];
  }
  return expandMarkers([trailing[0]]);
}

function normalizeMarker(value: string | undefined): string {
  if (!value) {
    return "";
  }
  return value.replace(/[()\[\]\s,;:]+/g, "").trim().toLowerCase();
}

function expandMarkers(values: Array<string | undefined>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    if (!value) {
      continue;
    }
    const normalized = value
      .replace(/[(){}\[\]]/g, " ")
      .replace(/[†‡*]/g, " ")
      .split(/[\s,;:/|]+/)
      .map((part) => normalizeMarker(part))
      .filter(Boolean);
    for (const marker of normalized) {
      if (seen.has(marker)) {
        continue;
      }
      seen.add(marker);
      out.push(marker);
    }
  }
  return out;
}

