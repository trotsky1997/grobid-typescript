import { renderFundingFunderTitleEntries } from "./tei_fulltext_formatter.js";
import { ParsedPdfSections } from "./types.js";
import { renderHeaderProfileDesc } from "./tei_profile_render_pipeline.js";
import { renderHeaderPublicationStmt } from "./tei_header_publication_pipeline.js";
import { renderHeaderSourceDesc } from "./tei_source_desc_pipeline.js";
import { xmlEscape } from "./tei_xml_utils.js";

export function renderTeiHeader(
  parsed: ParsedPdfSections,
  opts: { includeRawAffiliations?: boolean; includeStatementNotes?: boolean } = {},
): string {
  const titleStmtXml = renderHeaderTitleStmt(parsed);
  const publicationStmtXml = renderHeaderPublicationStmt(parsed, opts);
  const sourceDescXml = renderHeaderSourceDesc(parsed, opts);
  const profileDescXml = renderHeaderProfileDesc(parsed);
  return `<teiHeader>\n    <fileDesc>\n      ${titleStmtXml}\n      ${publicationStmtXml}\n      ${sourceDescXml}\n    </fileDesc>\n    ${profileDescXml}\n  </teiHeader>`;
}

function renderHeaderTitleStmt(parsed: ParsedPdfSections): string {
  const titleXml = parsed.title
    ? `<title level="a" type="main">${xmlEscape(parsed.title)}</title>`
    : "<title level=\"a\" type=\"main\"/>";
  const funderXml = parsed.funding?.length ? renderFundingFunderTitleEntries(parsed.funding) : "";
  return `<titleStmt>\n        ${titleXml}\n        ${funderXml}\n      </titleStmt>`;
}
