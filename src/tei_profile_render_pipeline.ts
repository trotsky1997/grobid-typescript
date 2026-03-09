import { ParsedPdfSections } from "./types.js";
import { xmlEscape } from "./tei_xml_utils.js";

export function renderHeaderProfileDesc(parsed: ParsedPdfSections): string {
  const abstract = parsed.abstractText ? `<abstract><p>${xmlEscape(parsed.abstractText)}</p></abstract>` : "";
  const keywords = renderHeaderKeywords(parsed);
  return `<profileDesc>${abstract}${keywords}</profileDesc>`;
}

function renderHeaderKeywords(parsed: ParsedPdfSections): string {
  const keywords = parsed.keywords ?? [];
  if (keywords.length === 0) {
    return "";
  }
  const termXml = keywords.map((keyword) => `<term>${xmlEscape(keyword)}</term>`).join("");
  return `<textClass><keywords>${termXml}</keywords></textClass>`;
}
