import { ParsedAffiliation } from "./types.js";
import { dedupeStrings } from "./header_span_pipeline.js";

export function flattenAffiliationStrings(parsed: ParsedAffiliation[], fallback: string[]): string[] {
  const values = parsed.flatMap((item) => {
    const combined = [...item.departments, ...item.laboratories, ...item.institutions, item.addrLine, item.settlement, item.region, item.postCode, item.country]
      .filter(Boolean)
      .map((value) => value!.trim())
      .filter(Boolean);
    return combined.length > 0 ? [combined.join(", ")] : [item.raw];
  });
  const normalized = dedupeStrings(values);
  return normalized.length > 0 ? normalized : fallback;
}

export function normalizeStructuredAffiliations(items: ParsedAffiliation[], authors: string[]): ParsedAffiliation[] {
  const authorNorms = new Set(authors.map(normalizeComparableText).filter(Boolean));
  const normalized = items
    .map((item) => {
      const institutions = item.institutions.filter((value) => !looksLikeInvalidAffiliationComponent(value, authorNorms));
      const departments = item.departments.filter((value) => !looksLikeInvalidAffiliationComponent(value, authorNorms));
      const laboratories = item.laboratories.filter((value) => !looksLikeInvalidAffiliationComponent(value, authorNorms));
      const addrLine = item.addrLine && !looksLikeInvalidAffiliationComponent(item.addrLine, authorNorms)
        ? normalizeAddressFragment(item.addrLine)
        : undefined;
      const note = item.note && !looksLikeAuthorLine(item.note) ? item.note : undefined;
      const settlement = item.settlement && !looksLikeInvalidAffiliationComponent(item.settlement, authorNorms) ? normalizeAffiliationFragment(item.settlement) : undefined;
      const region = item.region && !looksLikeInvalidAffiliationComponent(item.region, authorNorms) ? normalizeAffiliationFragment(item.region) : undefined;
      const country = item.country && !looksLikeInvalidAffiliationComponent(item.country, authorNorms) ? normalizeAffiliationFragment(item.country) : undefined;
      const normalizedInstitutions = dedupeStrings(institutions.map(normalizeAffiliationFragment).filter(Boolean));
      const normalizedDepartments = dedupeStrings(departments.map(normalizeAffiliationFragment).filter(Boolean));
      const normalizedLaboratories = dedupeStrings(laboratories.map(normalizeAffiliationFragment).filter(Boolean));
      const repaired = repairSplitInstitution(normalizedInstitutions, normalizedLaboratories, addrLine, settlement, item.raw);
      const upgradedInstitutions = repaired.institutions.map((institution) => {
        if (/^University of California$/i.test(institution) && country && /^[A-Z][A-Za-z'`.-]+(?:\s+[A-Z][A-Za-z'`.-]+){0,2}$/.test(country)) {
          return `${institution}, ${country}`;
        }
        return institution;
      });
      const finalCountry = upgradedInstitutions.some((institution) => /^University of California,\s+/i.test(institution)) ? undefined : country;
      return {
        ...item,
        institutions: upgradedInstitutions,
        departments: normalizedDepartments,
        laboratories: repaired.laboratories,
        addrLine: repaired.addrLine,
        note,
        settlement: repaired.settlement,
        region,
        country: finalCountry,
      };
    })
    .filter((item) => item.institutions.length > 0 || item.departments.length > 0 || item.laboratories.length > 0 || Boolean(item.addrLine || item.settlement || item.region || item.country || item.postCode || item.postBox));
  return splitCompositeAffiliationsByMarkerGaps(normalized);
}

export function splitRawAffiliationCandidates(values: string[]): string[] {
  const out: string[] = [];
  for (const value of values) {
    const normalized = dehyphenizeInline(value).replace(/\s+/g, " ").trim();
    if (!normalized) continue;
    const matches = Array.from(normalized.matchAll(/(?:^|[\s,;])(\d{1,2})\s+(?=[A-Z{])/g));
    if (matches.length <= 1) {
      out.push(normalized);
      continue;
    }
    const starts = matches
      .map((match) => {
        const marker = match[1];
        const markerIndex = match.index ?? 0;
        const digitIndex = normalized.indexOf(marker, markerIndex);
        return digitIndex >= 0 ? digitIndex : markerIndex;
      })
      .filter((index) => index >= 0);
    for (let i = 0; i < starts.length; i += 1) {
      const start = starts[i];
      const end = i + 1 < starts.length ? starts[i + 1] : normalized.length;
      const chunk = normalized.slice(start, end).replace(/^[,;:\s]+/, "").replace(/[ ,;:]+$/, "").trim();
      if (chunk) out.push(chunk);
    }
  }
  return dedupeStrings(out);
}

function splitCompositeAffiliationsByMarkerGaps(items: ParsedAffiliation[]): ParsedAffiliation[] {
  if (items.length <= 1) return items;
  const out: ParsedAffiliation[] = [];
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    out.push(item);
    const currentMarker = Number.parseInt((item.marker ?? "").trim(), 10);
    const nextMarker = Number.parseInt((items[index + 1]?.marker ?? "").trim(), 10);
    if (!Number.isFinite(currentMarker) || !Number.isFinite(nextMarker) || nextMarker !== currentMarker + 2) continue;
    if (item.institutions.length === 0 || item.laboratories.length === 0) continue;
    out[out.length - 1] = { ...item, laboratories: [] };
    out.push({ ...item, institutions: [], departments: [], laboratories: item.laboratories.slice(), marker: String(currentMarker + 1) });
  }
  return out;
}

function normalizeAffiliationFragment(text: string | undefined): string {
  if (!text) return "";
  return text
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "")
    .replace(/\bIndependent Researcher\b/gi, "")
    .replace(/\bCorresponding Author\b/gi, "")
    .replace(/\b\d+(?:,\d+)*\b/g, " ")
    .replace(/\b((?:University|Institute|Laboratory|Lab|College|School|Center|Centre)(?:\s+[A-Za-z'`.-]+){0,6})\s+[a-z][a-z0-9._-]{4,}\b/g, "$1")
    .replace(/\b([A-Z][A-Za-z'`.-]*(?:\s+[A-Z][A-Za-z'`.-]*){0,6}\s+(?:University|Institute|Laboratory|Lab|College|School|Center|Centre))\s+[a-z][a-z0-9._-]{4,}\b/g, "$1")
    .replace(/\s+/g, " ")
    .replace(/^[,;:\-]+/, "")
    .replace(/[ ,;:\-]+$/, "")
    .trim();
}

function repairSplitInstitution(
  institutions: string[],
  laboratories: string[],
  addrLine: string | undefined,
  settlement: string | undefined,
  raw: string | undefined,
): { institutions: string[]; laboratories: string[]; addrLine?: string; settlement?: string } {
  let nextAddrLine = addrLine;
  let nextSettlement = settlement;
  const nextInstitutions = [...institutions];
  const nextLaboratories = [...laboratories];
  if (nextInstitutions.length > 0 && nextAddrLine) {
    const last = nextInstitutions[nextInstitutions.length - 1];
    if (/\b(of|for|at|in|new|south|north|hong|san|los)$/i.test(last) && /^[A-Z][A-Za-z'`.-]+(?:\s+[A-Z][A-Za-z'`.-]+){0,3}$/.test(nextAddrLine)) {
      nextInstitutions[nextInstitutions.length - 1] = `${last} ${nextAddrLine}`.replace(/\s+/g, " ").trim();
      nextAddrLine = undefined;
    }
  }
  if (nextInstitutions.length > 0 && nextSettlement) {
    const last = nextInstitutions[nextInstitutions.length - 1];
    if (/\b(of|for|at|in|new|south|north|hong|san|los)$/i.test(last) && /^[A-Z][A-Za-z'`.-]+(?:\s+[A-Z][A-Za-z'`.-]+){0,3}$/.test(nextSettlement)) {
      nextInstitutions[nextInstitutions.length - 1] = `${last} ${nextSettlement}`.replace(/\s+/g, " ").trim();
      nextSettlement = undefined;
    }
  }
  if (nextInstitutions.length === 1 && raw) {
    const institution = nextInstitutions[0];
    const normalizedRaw = dehyphenizeInline(raw).replace(/\s+/g, " ").trim();
    const extended = new RegExp(`(${escapeRegExp(institution)}(?:\\s+[A-Z][A-Za-z'.-]+){1,4})`).exec(normalizedRaw);
    if (extended) {
      const candidate = normalizeAffiliationFragment(extended[1]);
      if (candidate.length > institution.length && !looksLikeAuthorLine(candidate)) {
        nextInstitutions[0] = candidate;
      }
    }
  }
  if (nextInstitutions.length === 1 && nextAddrLine && raw) {
    const institution = nextInstitutions[0];
    const compactAddr = nextAddrLine.replace(/\b\d+(?:,\d+)*\b/g, " ").replace(/\bIndependent Researcher\b/gi, " ").replace(/\s+/g, " ").trim();
    if (/^[A-Z][A-Za-z'`.-]+(?:\s+[A-Z][A-Za-z'`.-]+){0,3}$/.test(compactAddr)) {
      const combined = `${institution}, ${compactAddr}`;
      const normalizedRaw = dehyphenizeInline(raw).replace(/\s+/g, " ").trim();
      if (normalizedRaw.toLowerCase().includes(combined.toLowerCase()) || (/\b(?:university|college|institute)\b/i.test(institution) && compactAddr.length <= 24)) {
        nextInstitutions[0] = combined;
        nextAddrLine = undefined;
      }
    }
  }
  if (nextInstitutions.length === 1 && nextAddrLine) {
    const institution = nextInstitutions[0];
    const compactAddr = nextAddrLine.replace(/\b\d+(?:,\d+)*\b/g, " ").replace(/\bIndependent Researcher\b/gi, " ").replace(/\s+/g, " ").trim();
    if (/^University of California$/i.test(institution) && /^[A-Z][A-Za-z'`.-]+(?:\s+[A-Z][A-Za-z'`.-]+){0,2}$/.test(compactAddr)) {
      nextInstitutions[0] = `${institution}, ${compactAddr}`;
      nextAddrLine = undefined;
    }
    if (/^University of California$/i.test(institution) && raw) {
      const normalizedRaw = dehyphenizeInline(raw).replace(/\s+/g, " ").trim();
      const campusMatch = /University of California,\s*([A-Z][A-Za-z'`.-]+(?:\s+[A-Z][A-Za-z'`.-]+){0,2})/.exec(normalizedRaw);
      if (campusMatch) {
        nextInstitutions[0] = `University of California, ${campusMatch[1]}`;
      }
    }
  }
  if (nextLaboratories.length === 1 && nextSettlement) {
    const lab = nextLaboratories[0];
    if (/^[A-Z][A-Za-z'`.-]+$/.test(nextSettlement) && /\b(laboratory|lab|center|centre)\b/i.test(lab) && !lab.toLowerCase().startsWith(nextSettlement.toLowerCase())) {
      nextLaboratories[0] = `${nextSettlement} ${lab}`.replace(/\s+/g, " ").trim();
    }
  }
  if (nextAddrLine) nextAddrLine = normalizeAddressFragment(nextAddrLine);
  return {
    institutions: dedupeStrings(nextInstitutions.filter(Boolean)),
    laboratories: dedupeStrings(nextLaboratories.filter(Boolean)),
    addrLine: nextAddrLine,
    settlement: nextSettlement,
  };
}

function normalizeAddressFragment(text: string | undefined): string | undefined {
  if (!text) return undefined;
  const cleaned = text
    .replace(/\b\d+(?:,\d+)*\b/g, " ")
    .replace(/\bIndependent Researcher\b/gi, " ")
    .replace(/\bCorresponding Author\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[,;:\-]+/, "")
    .replace(/[ ,;:\-]+$/, "");
  return cleaned || undefined;
}

function looksLikeInvalidAffiliationComponent(text: string, authorNorms: Set<string>): boolean {
  if (looksLikeAuthorLine(text)) return true;
  if (/\b(university|institute|laboratory|lab|college|school|center|centre|polytechnic)\b/i.test(text)) return false;
  const normalized = normalizeComparableText(text);
  if (!normalized) return true;
  if (authorNorms.has(normalized)) return true;
  if (/\bindependent researcher\b/i.test(text)) return true;
  if (/^(?:\d+\s*)?(?:independent researcher|corresponding author)\b/i.test(text.trim())) return true;
  if (/^[A-Z][A-Za-z'`.-]+\s+[A-Z][A-Za-z'`.-]+(?:\s+\d+(?:,\d+)*)?(?:\s*[*†‡]+)?$/.test(text.trim())) return true;
  return false;
}

function looksLikeAuthorLine(text: string): boolean {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return false;
  if (/@/.test(normalized)) return true;
  const personPattern = /(?:^|,\s*)[A-Z][A-Za-z'`.-]+\s+[A-Z][A-Za-z'`.-]+/g;
  const matches = normalized.match(personPattern) ?? [];
  if (matches.length >= 2) return true;
  return /\b(corresponding author|contributed equally)\b/i.test(normalized);
}

function normalizeComparableText(value: string | undefined): string {
  if (!value) return "";
  return value.replace(/\s+/g, " ").replace(/[^\p{L}\p{N}\s]+/gu, " ").trim().toLowerCase();
}

function dehyphenizeInline(value: string): string {
  return value.replace(/([A-Za-z])-\s+([a-z])/g, "$1$2").replace(/\u00ad/g, "");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
