import { ParsedFunding } from "./types.js";

export function renderFundingListOrg(items: ParsedFunding[], xmlEscape: (input: string) => string): string {
  if (items.length === 0) {
    return "";
  }
  const normalizedItems = items.map((item) => normalizeFundingItem(item));
  const funderEntries = renderFundingFunderEntries(normalizedItems, xmlEscape);
  const orgs = normalizedItems.map((item, index) => renderFundingOrg(item, index, xmlEscape)).join("");
  const content = `${funderEntries}${orgs}`;
  return content ? `<listOrg type="funding">${content}</listOrg>` : "";
}

export function renderFundingFunderEntries(items: ParsedFunding[], xmlEscape: (input: string) => string): string {
  const normalizedItems = items.map((item) => normalizeFundingItem(item));
  return buildFundingFunderEntries(normalizedItems, xmlEscape);
}

export function normalizeFundingItems(items: ParsedFunding[]): ParsedFunding[] {
  return items.map((item) => normalizeFundingItem(item));
}

function renderFundingOrg(item: ParsedFunding, index: number, xmlEscape: (input: string) => string): string {
  const xmlId = getFundingXmlId(index);
  const content = [
    item.funders.map((value) => `<orgName type="funder">${xmlEscape(value)}</orgName>`).join(""),
    item.institutions.map((value) => `<orgName type="institution">${xmlEscape(value)}</orgName>`).join(""),
    item.infrastructures.map((value) => `<orgName type="infrastructure">${xmlEscape(value)}</orgName>`).join(""),
    item.programNames.map((value) => `<orgName type="program">${xmlEscape(value)}</orgName>`).join(""),
    item.projectNames.map((value) => `<orgName type="project">${xmlEscape(value)}</orgName>`).join(""),
    item.grantNumbers.map((value) => `<idno type="grant-number">${xmlEscape(value)}</idno>`).join(""),
    item.grantNames.map((value) => `<idno type="grant-name">${xmlEscape(value)}</idno>`).join(""),
    item.persons.map((value) => `<persName>${xmlEscape(value)}</persName>`).join(""),
  ].join("");
  if (!content) {
    return "";
  }
  return `<org xml:id="${xmlId}">${content}</org>`;
}

function buildFundingFunderEntries(items: ParsedFunding[], xmlEscape: (input: string) => string): string {
  const grouped = new Map<string, { name: string; refs: string[] }>();
  const anonymousRefs: string[] = [];
  items.forEach((item, index) => {
    const fundingRef = `#${getFundingXmlId(index)}`;
    const funders = uniqueNormalizedStrings(item.funders);
    if (funders.length === 0) {
      anonymousRefs.push(fundingRef);
      return;
    }
    funders.forEach((funder) => {
      const signature = funder.toLowerCase();
      const current = grouped.get(signature) ?? { name: funder, refs: [] };
      if (!current.refs.includes(fundingRef)) {
        current.refs.push(fundingRef);
      }
      grouped.set(signature, current);
    });
  });
  const funderXml = Array.from(grouped.values())
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((entry) => {
      const refAttr = entry.refs.length > 0 ? ` ref="${entry.refs.join(" ")}"` : "";
      return `<funder${refAttr}><orgName type="funder">${xmlEscape(entry.name)}</orgName></funder>`;
    })
    .join("");
  if (anonymousRefs.length === 0) {
    return funderXml;
  }
  const anonymous = `<funder ref="${anonymousRefs.join(" ")}"><orgName type="funder">Unknown funder</orgName></funder>`;
  return `${funderXml}${anonymous}`;
}

function normalizeFundingItem(item: ParsedFunding): ParsedFunding {
  return {
    ...item,
    funders: uniqueNormalizedStrings(item.funders),
    grantNumbers: uniqueNormalizedStrings(item.grantNumbers),
    grantNames: uniqueNormalizedStrings(item.grantNames),
    programNames: uniqueNormalizedStrings(item.programNames),
    projectNames: uniqueNormalizedStrings(item.projectNames),
    persons: uniqueNormalizedStrings(item.persons),
    affiliations: uniqueNormalizedStrings(item.affiliations),
    institutions: uniqueNormalizedStrings(item.institutions),
    infrastructures: uniqueNormalizedStrings(item.infrastructures),
  };
}

function uniqueNormalizedStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const normalized = normalizeFundingText(value);
    if (!normalized) {
      continue;
    }
    const signature = normalized.toLowerCase();
    if (seen.has(signature)) {
      continue;
    }
    seen.add(signature);
    result.push(normalized);
  }
  return result;
}

function normalizeFundingText(value: string | undefined): string {
  if (!value) {
    return "";
  }
  return value
    .replace(/-\s+([a-z])/g, "$1")
    .replace(/\s+/g, " ")
    .replace(/[;,:-]+$/g, "")
    .trim();
}

function getFundingXmlId(index: number): string {
  return `funding${index}`;
}
