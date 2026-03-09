import { resolveAuthorAffiliationGraph } from "./author_affiliation_pipeline.js";
import { ParsedAffiliation, ParsedPdfSections } from "./types.js";
import { xmlEscape, xmlEscapeAttr } from "./tei_xml_utils.js";

export function renderHeaderSourceDesc(
  parsed: ParsedPdfSections,
  opts: { includeRawAffiliations?: boolean } = {},
): string {
  const authorAffiliationGraph = resolveAuthorAffiliationGraph(parsed);
  const affiliationEntries = authorAffiliationGraph.affiliationEntries;
  const linkedAffiliationIds = new Set(authorAffiliationGraph.linkedAffiliationIds);
  const rawAffiliationXml = opts.includeRawAffiliations
    ? parsed.affiliations.map((affiliation) => `<note type="raw_affiliation">${xmlEscape(affiliation)}</note>`).join("")
    : "";
  const emailXml = splitEmailValues(parsed.emails)
    .map((email) => `<idno type="email">${xmlEscape(email)}</idno>`)
    .join("");
  const authorXml = renderHeaderAuthors(authorAffiliationGraph.authors, affiliationEntries);
  const unlinkedAffiliationXml = affiliationEntries
    .filter((entry) => !linkedAffiliationIds.has(entry.xmlId))
    .map((entry) => renderAffiliationTei(entry.affiliation, entry.xmlId))
    .join("");
  const analyticBody = [
    authorXml,
    parsed.title ? `<title level="a" type="main">${xmlEscape(parsed.title)}</title>` : "",
    unlinkedAffiliationXml,
    rawAffiliationXml,
    emailXml,
  ].join("");
  return `<sourceDesc><biblStruct><analytic>${analyticBody}</analytic></biblStruct></sourceDesc>`;
}

function splitEmailValues(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const normalized = value
      .replace(/\s*\[\s*at\s*\]\s*/gi, "@")
      .replace(/\s*\(\s*at\s*\)\s*/gi, "@")
      .replace(/\s+at\s+/gi, "@")
      .replace(/\s+/g, " ");
    const matches = Array.from(normalized.matchAll(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi), (match) => match[0]);
    const candidates = matches.length > 0
      ? matches
      : normalized.split(/[;,，；]/).map((item) => item.trim()).filter(Boolean);
    for (const candidate of candidates) {
      const email = candidate.replace(/\s+/g, "").replace(/^[<(\[]+|[>)\].,;:]+$/g, "");
      if (!/@/.test(email)) continue;
      const key = email.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push(email);
      }
    }
  }
  return out;
}

function renderHeaderAuthors(
  authors: Array<{ name: string; refs: string[] }>,
  affiliationEntries: Array<{ xmlId: string; affiliation: ParsedAffiliation }>,
): string {
  return authors
    .map((author) => {
      const refAttr = author.refs.length > 0 ? ` ref="${author.refs.map((ref) => `#${ref}`).join(" ")}"` : "";
      const inlineAffiliations = author.refs
        .map((ref) => affiliationEntries.find((entry) => entry.xmlId === ref))
        .filter((entry): entry is { xmlId: string; affiliation: ParsedAffiliation } => Boolean(entry))
        .map((entry) => renderAffiliationTei(entry.affiliation, entry.xmlId))
        .join("");
      return `<author${refAttr}><persName>${xmlEscape(author.name)}</persName>${inlineAffiliations}</author>`;
    })
    .join("");
}

function renderAffiliationTei(affiliation: ParsedAffiliation, key?: string): string {
  const orgParts = [
    ...affiliation.departments.map((value) => `<orgName type="department">${xmlEscape(value)}</orgName>`),
    ...affiliation.laboratories.map((value) => `<orgName type="laboratory">${xmlEscape(value)}</orgName>`),
    ...affiliation.institutions.map((value) => `<orgName type="institution">${xmlEscape(value)}</orgName>`),
  ].join("");
  const addressParts = [
    affiliation.addrLine ? `<addrLine>${xmlEscape(affiliation.addrLine)}</addrLine>` : "",
    affiliation.postBox ? `<postBox>${xmlEscape(affiliation.postBox)}</postBox>` : "",
    affiliation.postCode ? `<postCode>${xmlEscape(affiliation.postCode)}</postCode>` : "",
    affiliation.settlement ? `<settlement>${xmlEscape(affiliation.settlement)}</settlement>` : "",
    affiliation.region ? `<region>${xmlEscape(affiliation.region)}</region>` : "",
    affiliation.country ? `<country>${xmlEscape(affiliation.country)}</country>` : "",
  ].join("");
  const marker = affiliation.marker ? `<label>${xmlEscape(affiliation.marker)}</label>` : "";
  const note = affiliation.note ? `<note type="affiliation">${xmlEscape(affiliation.note)}</note>` : "";
  const keyAttr = key ? ` key="${xmlEscapeAttr(key)}"` : "";
  return `<affiliation${keyAttr}>${marker}${orgParts}${addressParts ? `<address>${addressParts}</address>` : ""}${note}</affiliation>`;
}
