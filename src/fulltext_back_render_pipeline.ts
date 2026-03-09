import { ParsedFunding, ParsedPdfSections } from "./types.js";
import {
  normalizeFundingItems,
  renderFundingFunderEntries,
  renderFundingListOrg as renderFundingListOrgXml,
} from "./funding_render_pipeline.js";

export function renderFulltextBackMatter(parsed: ParsedPdfSections): string {
  const chunks: string[] = [];
  const fundingList = renderFundingListOrg(parsed.funding ?? []);
  if (fundingList) {
    chunks.push(fundingList);
  }
  for (const [type, text] of [
    ["availability", parsed.availability],
    ["conflict", parsed.conflict],
    ["contribution", parsed.contribution],
    ["funding", parsed.fundingNote],
  ] as const) {
    const section = renderStatementSection(type, text);
    if (section) {
      chunks.push(section);
    }
  }
  return chunks.join("");
}

export function renderFundingFunderTitleEntries(items: ParsedFunding[]): string {
  if (items.length === 0) {
    return "";
  }
  return renderFundingFunderEntries(normalizeFundingItems(items), xmlEscape);
}

function renderStatementSection(type: "availability" | "conflict" | "contribution" | "funding", text: string | undefined): string {
  if (!text?.trim()) {
    return "";
  }
  const head = type === "availability"
    ? "Availability"
    : type === "conflict"
      ? "Conflict of interest"
      : type === "contribution"
        ? "Author contributions"
        : "Funding";
  return `<div type="${type}"><head>${xmlEscape(head)}</head><p>${xmlEscape(text)}</p></div>`;
}

function renderFundingListOrg(items: ParsedFunding[]): string {
  return renderFundingListOrgXml(items, xmlEscape);
}

function xmlEscape(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
